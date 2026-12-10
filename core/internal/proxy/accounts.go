package proxy

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/accounts"
	"github.com/armanlife/firefox-vpn-client/core/internal/controlplane"
	"github.com/armanlife/firefox-vpn-client/core/internal/fxa"
	"github.com/armanlife/firefox-vpn-client/core/internal/guardian"
	"github.com/armanlife/firefox-vpn-client/core/internal/logx"
)

// unavailableAccountRetry spaces retries of an account Guardian rejected
// even after refresh and activation.
const unavailableAccountRetry = 15 * time.Minute

// AccountPool connects the stored accounts to ProxyPass acquisition: it asks
// the manager for the account to use, loads and refreshes its credentials,
// and records every outcome (quota, rejection, sign-in requirement) so the
// manager can fail over to the next account.
type AccountPool struct {
	store *accounts.Store
	mgr   *accounts.Manager

	mu    sync.Mutex
	auths map[string]*runtimeAuth
}

func NewAccountPool(store *accounts.Store, mgr *accounts.Manager) *AccountPool {
	return &AccountPool{store: store, mgr: mgr, auths: make(map[string]*runtimeAuth)}
}

// AuthFor returns the cached or stored credentials of an account.
func (p *AccountPool) AuthFor(acc accounts.Account) (*runtimeAuth, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if auth, ok := p.auths[acc.ID]; ok {
		return auth, nil
	}
	creds, err := p.store.Credentials(acc.ID)
	if err != nil {
		return nil, err
	}
	auth := &runtimeAuth{
		Token: &fxa.TokenResponse{
			AccessToken:  creds.AccessToken,
			RefreshToken: creds.RefreshToken,
			Scope:        creds.Scope,
			ExpiresIn:    creds.ExpiresIn,
			TokenType:    "bearer",
			ClientID:     creds.ClientID,
		},
		ObtainedAt: creds.ObtainedAt,
		accountID:  acc.ID,
		persist:    p.persist,
	}
	p.auths[acc.ID] = auth
	return auth, nil
}

// persist stores refreshed credentials in the account's own file and keeps
// them as the cached auth of that account.
func (p *AccountPool) persist(auth *runtimeAuth) error {
	p.mu.Lock()
	p.auths[auth.accountID] = auth
	p.mu.Unlock()
	return p.store.SaveCredentials(auth.accountID, &fxa.SavedTokens{
		AccessToken:  auth.Token.AccessToken,
		RefreshToken: auth.Token.RefreshToken,
		Scope:        auth.Token.Scope,
		ObtainedAt:   auth.ObtainedAt,
		ExpiresIn:    auth.Token.ExpiresIn,
		ClientID:     auth.Token.ClientID,
	})
}

// ActiveName returns the display name of the active account.
func (p *AccountPool) ActiveName() string {
	if acc, ok := p.mgr.Active(); ok {
		return acc.Name()
	}
	return ""
}

// AcquirePass returns a usable ProxyPass from the active account or, when
// that account cannot supply one, from the next usable account in priority
// order. Failures that affect every account alike (network, Guardian
// outage, region refusal) are returned without trying other accounts. An
// account set aside at the switch threshold goes on with the pass it
// supplied when no other account supplies one after all.
func (p *AccountPool) AcquirePass(ctx context.Context, endpoint string) (*runtimeAuth, *guardian.ProxyPassInfo, error) {
	return p.acquirePass(ctx, endpoint, false)
}

// AcquirePassForced is AcquirePass that always fetches a fresh
// pass: the stored pass is never reused. The renewal path uses
// it (build 2114; mozilla-regression-plan.md mechanism 1): a
// renewal satisfied by the stored pass it exists to replace is
// no renewal at all — with the reuse margin (1 min) below the
// renewal lead (2 min), the scheduled renewal re-adopted the
// expiring pass until its last minute, when the first real
// fetch went direct and met the region refusal.
func (p *AccountPool) AcquirePassForced(ctx context.Context, endpoint string) (*runtimeAuth, *guardian.ProxyPassInfo, error) {
	return p.acquirePass(ctx, endpoint, true)
}

func (p *AccountPool) acquirePass(ctx context.Context, endpoint string, force bool) (*runtimeAuth, *guardian.ProxyPassInfo, error) {
	previous, hadActive := p.mgr.Active()
	tried := make(map[string]bool)
	// setAside is the first account this call set aside at the switch
	// threshold, with the pass it supplied.
	var setAside *heldPass
	for {
		acc, err := p.mgr.Candidate(tried)
		if err != nil {
			return p.resumeSetAside(setAside, previous, hadActive, err)
		}
		tried[acc.ID] = true

		auth, pass, err := p.passFor(ctx, endpoint, acc, force)
		switch outcome := p.Record(acc, pass, err); outcome {
		case accountUsable:
			if err := p.mgr.Activate(acc.ID); err != nil {
				logx.Warn("persisting active account failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
			}
			p.logSelected(acc, previous, hadActive)
			return auth, pass, nil
		case AccountSkipped:
			// A valid pass with quota left is skipped only when its account
			// reached the switch threshold while another one can take over.
			if setAside == nil && err == nil && !isQuotaExhausted(pass) {
				setAside = &heldPass{acc: acc, auth: auth, pass: pass}
			}
			continue
		default:
			return p.resumeSetAside(setAside, previous, hadActive, err)
		}
	}
}

// heldPass is the pass of an account AcquirePass set aside.
type heldPass struct {
	acc  accounts.Account
	auth *runtimeAuth
	pass *guardian.ProxyPassInfo
}

// resumeSetAside ends AcquirePass when no other account supplied a pass
// (err says why): the account set aside at the switch threshold, if any,
// is put back in use with the pass it supplied, rather than the proxy
// stopping while that account still has quota left.
func (p *AccountPool) resumeSetAside(held *heldPass, previous accounts.Account, hadActive bool, err error) (*runtimeAuth, *guardian.ProxyPassInfo, error) {
	if held == nil {
		return nil, nil, err
	}
	resumed, saveErr := p.mgr.Resume(held.acc.ID)
	if saveErr != nil {
		logx.Warn("persisting active account failed account=%s err=%s", logx.Email(held.acc.Name()), logx.Err(saveErr))
	}
	if !resumed {
		return nil, nil, err
	}
	logx.Info("no other account could take over; going on past the switch threshold account=%s err=%s", logx.Email(held.acc.Name()), logx.Err(err))
	p.logSelected(held.acc, previous, hadActive)
	return held.auth, held.pass, nil
}

// logSelected logs a change of the active account to acc.
func (p *AccountPool) logSelected(acc, previous accounts.Account, hadActive bool) {
	if hadActive && previous.ID != acc.ID {
		logx.Info("active account switched from=%s to=%s reason=%q", logx.Email(previous.Name()), logx.Email(acc.Name()), accountStatusReason(p.mgr, previous.ID))
	} else if !hadActive {
		logx.Info("active account selected account=%s", logx.Email(acc.Name()))
	}
}

// storedPassReuseMargin is how much life a stored pass must have
// left to be used without a fetch (Kumiho's prepared-pass reuse
// window is the same minute).
const storedPassReuseMargin = time.Minute

// passFor refreshes the account's credentials when needed and fetches a
// pass, recovering from Guardian rejections like the single-account path.
// A token that no longer works surfaces as ErrReauthRequired for the
// dashboard sign-in flow (upstream removed the automatic re-login with
// the stored password; this build does not restore it).
//
// Build 2034 (the bootstrap): unless force is set, a stored pass with
// life left is returned WITHOUT any control-plane fetch — that is what
// lets a region-blocked user connect after one prepared handoff. Every
// freshly fetched pass is persisted for the next start. When a fetch
// is refused for the region (HTTP 451) and a bootstrap egress is
// configured and not already in use, the fetch is retried ONCE through
// it.
func (p *AccountPool) passFor(ctx context.Context, endpoint string, acc accounts.Account, force bool) (*runtimeAuth, *guardian.ProxyPassInfo, error) {
	auth, err := p.AuthFor(acc)
	if err != nil {
		return nil, nil, fmt.Errorf("%w: loading credentials: %w", fxa.ErrReauthRequired, err)
	}
	auth, err = FreshRuntimeAuth(ctx, auth)
	if err != nil {
		return nil, nil, err
	}
	if !force {
		if stored, ok := p.storedPass(acc); ok {
			return auth, stored, nil
		}
	}
	viaRelay := controlplane.InBootstrapEgress(ctx) && controlplane.Bootstrap() == controlplane.BootstrapRelay
	auth, pass, err := p.fetchPassSequence(ctx, guardianEndpointFor(endpoint, viaRelay), acc, auth)
	if err != nil && errors.Is(err, guardian.ErrRegionUnavailable) &&
		controlplane.Bootstrap() != controlplane.BootstrapNone &&
		!controlplane.InBootstrapEgress(ctx) {
		var bAuth *runtimeAuth
		var bPass *guardian.ProxyPassInfo
		berr := controlplane.WithBootstrapEgress(ctx, func(ctx context.Context) error {
			var rerr error
			bAuth, bPass, rerr = p.fetchPassSequence(ctx, guardianEndpointFor(endpoint, controlplane.Bootstrap() == controlplane.BootstrapRelay), acc, auth)
			return rerr
		})
		if berr == nil {
			auth, pass, err = bAuth, bPass, nil
			logx.Info("proxy pass fetched through the bootstrap egress account=%s", logx.Email(acc.Name()))
		} else {
			logx.Warn("bootstrap pass fetch failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(berr))
		}
	}
	if err == nil && pass != nil {
		if serr := p.store.SavePass(acc.ID, pass); serr != nil {
			logx.Warn("storing proxy pass failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(serr))
		}
	}
	return auth, pass, err
}

// guardianEndpointFor picks the Guardian endpoint of a pass fetch.
// A fetch riding the Worker-relay egress calls Guardian at the
// relay contract's host (guardian.mozilla.org — the production
// vpn.mozilla.org is not on the relay's allowlist); any other
// fetch, and any custom configured endpoint, is untouched.
func guardianEndpointFor(endpoint string, viaRelayEgress bool) string {
	if viaRelayEgress && (endpoint == "" || endpoint == guardian.DefaultEndpoint) {
		return "https://guardian.mozilla.org"
	}
	return endpoint
}

// fetchPassSequence is one full pass-fetch attempt for an
// authenticated account: the fetch itself and Guardian's rejection
// recovery (refresh, activate). A token that turns out refused
// surfaces as ErrReauthRequired for the dashboard sign-in flow.
func (p *AccountPool) fetchPassSequence(ctx context.Context, endpoint string, acc accounts.Account, auth *runtimeAuth) (*runtimeAuth, *guardian.ProxyPassInfo, error) {
	pass, err := fetchProxyPassCtx(ctx, endpoint, auth.Token.AccessToken)
	if errors.Is(err, guardian.ErrTokenInvalid) {
		auth, pass, err = recoverGuardianRejection(ctx, endpoint, auth, err, nil)
		if tokensRefused(err) {
			return nil, nil, fmt.Errorf("%w: %w", fxa.ErrReauthRequired, err)
		}
	}
	return auth, pass, err
}

// storedPass returns the account's persisted pass when it still has
// more than storedPassReuseMargin of life.
func (p *AccountPool) storedPass(acc accounts.Account) (*guardian.ProxyPassInfo, bool) {
	pass, ok, err := p.store.LoadPass(acc.ID)
	if err != nil {
		logx.Warn("reading stored proxy pass failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
		return nil, false
	}
	if !ok || pass == nil {
		return nil, false
	}
	if time.Until(pass.ExpiresAt()) <= storedPassReuseMargin {
		return nil, false
	}
	return pass, true
}

// PreparePass fetches a FRESH pass for the account AcquirePass would
// pick, and persists it (build 2034). It is the daemon side of the
// app's bootstrap handoff: the caller wraps it in the bootstrap
// egress window, so the fetch exits through the donor engine or the
// Worker relay while the app holds that route open.
func (p *AccountPool) PreparePass(ctx context.Context, endpoint string) (*guardian.ProxyPassInfo, error) {
	tried := make(map[string]bool)
	for {
		acc, err := p.mgr.Candidate(tried)
		if err != nil {
			return nil, err
		}
		tried[acc.ID] = true
		_, pass, err := p.passFor(ctx, endpoint, acc, true)
		switch outcome := p.Record(acc, pass, err); outcome {
		case accountUsable:
			if err := p.mgr.Activate(acc.ID); err != nil {
				logx.Warn("persisting active account failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
			}
			return pass, nil
		case AccountSkipped:
			continue
		default:
			return nil, err
		}
	}
}

// StoredPassExpiry reports when the active account's stored pass
// expires (zero when none is stored), for the status view.
func (p *AccountPool) StoredPassExpiry() time.Time {
	acc, ok := p.mgr.Active()
	if !ok {
		return time.Time{}
	}
	pass, ok, err := p.store.LoadPass(acc.ID)
	if err != nil || !ok || pass == nil {
		return time.Time{}
	}
	return pass.ExpiresAt()
}

// tokensRefused reports whether err means the account's tokens are no
// longer accepted, which a new sign-in fixes. An account Guardian does not
// entitle stays refused with new tokens too.
func tokensRefused(err error) bool {
	if errors.Is(err, fxa.ErrReauthRequired) {
		return true
	}
	return errors.Is(err, guardian.ErrTokenInvalid) && !errors.Is(err, guardian.ErrNotEntitled)
}

type accountOutcome int

const (
	accountUsable accountOutcome = iota
	AccountSkipped
	accountFailed
)

// Record stores the quota state and status that the pass request revealed
// and classifies the outcome.
func (p *AccountPool) Record(acc accounts.Account, pass *guardian.ProxyPassInfo, err error) accountOutcome {
	var usage *guardian.ProxyUsage
	if pass != nil {
		usage = pass.Usage
	} else {
		usage = guardian.UsageFromError(err)
	}
	if usage != nil {
		reached, saveErr := p.mgr.ObserveUsage(acc.ID, AccountUsage(usage))
		if saveErr != nil {
			logx.Warn("saving account usage failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(saveErr))
		}
		if reached {
			return AccountSkipped
		}
	}

	now := time.Now()
	switch {
	case err == nil && isQuotaExhausted(pass):
		p.warnIfFailed(acc, p.mgr.Reserve(acc.ID, accounts.Why{Code: accounts.ReasonQuotaExhausted, Text: "monthly quota exhausted"}, resetTime(usage)))
		return AccountSkipped
	case err == nil:
		return accountUsable
	case errors.Is(err, guardian.ErrQuotaExceeded):
		reset := resetTime(usage)
		if reset.IsZero() {
			if retryAfter := guardian.RetryAfter(err); retryAfter > 0 {
				reset = now.Add(retryAfter)
			}
		}
		p.warnIfFailed(acc, p.mgr.Reserve(acc.ID, accounts.Why{Code: accounts.ReasonQuotaExhausted, Text: "monthly quota exhausted (HTTP 429)"}, reset))
		return AccountSkipped
	case errors.Is(err, fxa.ErrReauthRequired):
		logx.Warn("account needs a new sign-in account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
		why := accounts.Why{Code: accounts.ReasonSignInRequired, Text: "Firefox Account sign-in required"}
		p.warnIfFailed(acc, p.mgr.MarkReauthRequired(acc.ID, why))
		p.Forget(acc.ID)
		return AccountSkipped
	case errors.Is(err, guardian.ErrTokenInvalid):
		logx.Warn("account rejected by Guardian account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
		p.warnIfFailed(acc, p.mgr.MarkUnavailable(acc.ID, accounts.Why{Code: accounts.ReasonNotEntitled, Text: "rejected by Guardian (not entitled or token refused)"}, now.Add(unavailableAccountRetry)))
		return AccountSkipped
	default:
		return accountFailed
	}
}

// observeActiveUsage records usage of the active account and reports
// whether it should hand over to the next account, and which account that
// is.
func (p *AccountPool) observeActiveUsage(usage *guardian.ProxyUsage) (accounts.Account, bool) {
	acc, ok := p.mgr.Active()
	if !ok || usage == nil {
		return accounts.Account{}, false
	}
	reached, err := p.mgr.ObserveUsage(acc.ID, AccountUsage(usage))
	if err != nil {
		logx.Warn("saving account usage failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
	}
	return acc, reached
}

// resumeAfterQuotaCheck puts acc back in use when a quota check set it
// aside at the switch threshold and no other account then supplied a pass
// (err says why). Its current pass goes on, as when the threshold is
// crossed at a pass renewal (resumeSetAside), instead of acc staying
// reserved until its quota reset while the next account keeps failing.
// A spent account is left reserved.
func (p *AccountPool) resumeAfterQuotaCheck(acc accounts.Account, err error) {
	resumed, saveErr := p.mgr.Resume(acc.ID)
	if saveErr != nil {
		logx.Warn("persisting active account failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(saveErr))
	}
	if resumed {
		logx.Info("no other account could take over; going on past the switch threshold account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
	}
}

func (p *AccountPool) Forget(id string) {
	p.mu.Lock()
	delete(p.auths, id)
	p.mu.Unlock()
}

func (p *AccountPool) warnIfFailed(acc accounts.Account, err error) {
	if err != nil {
		logx.Warn("saving account status failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
	}
}

func AccountUsage(u *guardian.ProxyUsage) accounts.Usage {
	return accounts.Usage{
		Unlimited:      u.Unlimited,
		LimitBytes:     u.Limit,
		RemainingBytes: u.Remaining,
		ResetAt:        u.Reset,
		CheckedAt:      time.Now(),
	}
}

func resetTime(u *guardian.ProxyUsage) time.Time {
	if u == nil {
		return time.Time{}
	}
	return u.Reset
}

func accountStatusReason(mgr *accounts.Manager, id string) string {
	for _, acc := range mgr.Accounts() {
		if acc.ID == id {
			if acc.Reason != "" {
				return acc.Reason
			}
			return string(acc.Status)
		}
	}
	return ""
}

// DeviceRegistration enables the connected-services device record; tests
// turn it off so no background request outlives their mock transport.
var DeviceRegistration = func() *atomic.Bool { var b atomic.Bool; b.Store(true); return &b }()

// noteRevoked records a refused refresh token without interrupting the only
// active account while its current access token can still be used.
func (p *AccountPool) noteRevoked(acc accounts.Account, err error) {
	active, ok := p.mgr.Active()
	if ok && active.ID == acc.ID {
		if _, alt := p.mgr.Candidate(map[string]bool{acc.ID: true}); alt != nil {
			logx.Warn("the account must sign in again once its current access token expires account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
			return
		}
	}
	p.Record(acc, nil, err)
}

// EnsureDevice registers this program as "Firefox's built-in VPN" in the
// account's connected services, once per refresh token.
func (p *AccountPool) EnsureDevice(ctx context.Context, id string) {
	if !DeviceRegistration.Load() {
		return
	}
	acc, err := p.store.Get(id)
	if err != nil {
		return
	}
	creds, err := p.store.Credentials(id)
	if err != nil || creds.RefreshToken == "" {
		return
	}
	fingerprint := tokenFingerprint(creds.RefreshToken)
	if acc.DeviceID != "" && acc.DeviceToken == fingerprint {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*APIRequestTimeout)
	defer cancel()
	device, err := fxa.RegisterDevice(ctx, creds.RefreshToken, "", fxa.DeviceName)
	if errors.Is(err, fxa.ErrReauthRequired) {
		// Mozilla refused the refresh token: it was revoked (for example
		// removed from the account's connected services). Guardian may
		// accept the access token for hours more, so nothing else would
		// notice before it expires.
		logx.Warn("Mozilla refused the account's refresh token account=%s err=%s", logx.Email(acc.Name()), fxa.Message(err))
		p.noteRevoked(acc, err)
		return
	}
	if err != nil {
		logx.Warn("registering the connected-services name failed account=%s err=%s", logx.Email(acc.Name()), fxa.Message(err))
		return
	}
	if err := p.store.SaveDevice(id, device.ID, fingerprint); err != nil {
		logx.Warn("saving the device record failed account=%s err=%s", logx.Email(acc.Name()), logx.Err(err))
		return
	}
	logx.Info("account shows as %q in its connected services account=%s", device.Name, logx.Email(acc.Name()))
}

// EnsureDevices registers every account that has no device record yet.
func (p *AccountPool) EnsureDevices(ctx context.Context) {
	list, err := p.store.List()
	if err != nil {
		return
	}
	for _, acc := range list {
		if ctx.Err() != nil {
			return
		}
		p.EnsureDevice(ctx, acc.ID)
	}
}

func tokenFingerprint(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:6])
}
