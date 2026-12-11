package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/armanlife/firefox-vpn-client/core/internal/fxa"
	"github.com/armanlife/firefox-vpn-client/core/internal/logx"
	"github.com/armanlife/firefox-vpn-client/core/internal/proxy"
	"github.com/armanlife/firefox-vpn-client/core/internal/resolver"
)

const (
	// signInTimeout bounds a whole dashboard sign-in, including the time
	// the person needs to read an email or solve a CAPTCHA.
	signInTimeout = 15 * time.Minute
	// signInRetention keeps finished sign-ins visible to the dashboard.
	signInRetention = 10 * time.Minute
	// maxCodeAttempts bounds retries of a wrong verification code.
	maxCodeAttempts = 5
)

// Sign-in steps reported to the dashboard. The "need_*" steps wait for input.
const (
	stepWorking     = "working"
	stepEmailCode   = "need_email_code"
	stepTOTP        = "need_totp"
	stepUnblockCode = "need_unblock_code"
	stepCaptcha     = "need_captcha"
	stepEmailLink   = "need_email_link"
	// stepBrowser (build 2033): the sign-in continues in a
	// WebView on Mozilla's own pages (the Kumiho contract);
	// the view's AuthURL is where it starts, and the code
	// arrives through the browser-answer route.
	stepBrowser     = "need_browser"
	stepDone        = "done"
	stepFailed      = "failed"
	stepCancelled   = "cancelled"
)

var errSignInCancelled = errors.New("sign-in cancelled")

// signInView is the dashboard's view of a sign-in. It never contains the
// password or any token.
type signInView struct {
	ID      string `json:"id"`
	Email   string `json:"email"`
	Step    string `json:"step"`
	Message string `json:"message"`
	// Error is what went wrong with the last answer or the sign-in, shown
	// apart from the instruction in Message; ErrorCode says which, for
	// apps to say it in their language ("" for anything else).
	Error     string `json:"error,omitempty"`
	ErrorCode string `json:"error_code,omitempty"`
	// PasswordAccepted is set once Mozilla accepted the email and the
	// password (the steps after it confirm the sign-in), so an app can let
	// a password manager save them only then.
	PasswordAccepted bool      `json:"password_accepted,omitempty"`
	Captcha          string    `json:"captcha,omitempty"`
	AccountID        string    `json:"account_id,omitempty"`
	// AuthURL is the browser sign-in's authorize URL, present
	// while the step is need_browser (build 2033).
	AuthURL string    `json:"auth_url,omitempty"`
	Updated          time.Time `json:"updated"`
}

// signIn runs one interactive Firefox Accounts sign-in in the background.
// Whenever FxA needs something from the person (a code or a CAPTCHA
// answer), it publishes a "need_*" step and waits for input.
type signIn struct {
	mu     sync.Mutex
	view   signInView
	input  chan string
	cancel context.CancelFunc

	// Browser sign-in state (build 2033): the PKCE verifier
	// and anti-CSRF state minted at start, and the channel
	// the intercepted redirect's answer arrives on. Nil for
	// password sign-ins.
	browserVerifier string
	browserState    string
	browserAnswer   chan browserResult
}

// browserResult is what the WebView intercepted on the
// success redirect: the authorization code and the state it
// came back with, or the error FxA put in the URL instead.
type browserResult struct {
	code  string
	state string
	err   string
}

type signInRegistry struct {
	d        *Daemon
	mu       sync.Mutex
	sessions map[string]*signIn
}

func newSignInRegistry(d *Daemon) *signInRegistry {
	return &signInRegistry{d: d, sessions: make(map[string]*signIn)}
}

// begin registers a sign-in for email and starts run in the background.
func (r *signInRegistry) begin(email string, run func(ctx context.Context, s *signIn)) (signInView, error) {
	var idBytes [12]byte
	if _, err := rand.Read(idBytes[:]); err != nil {
		return signInView{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), signInTimeout)
	s := &signIn{
		view:   signInView{ID: hex.EncodeToString(idBytes[:]), Email: email, Step: stepWorking, Message: "Signing in", Updated: time.Now()},
		input:  make(chan string),
		cancel: cancel,
	}
	r.mu.Lock()
	r.pruneLocked()
	r.sessions[s.view.ID] = s
	r.mu.Unlock()
	go func() {
		defer cancel()
		run(ctx, s)
	}()
	return s.snapshot(), nil
}

// start begins a sign-in for email and password.
func (r *signInRegistry) start(email, password string) (signInView, error) {
	email = fxa.NormalizeEmail(email)
	if email == "" || password == "" {
		return signInView{}, errors.New("email and password are required")
	}
	return r.begin(email, func(ctx context.Context, s *signIn) { s.run(ctx, r.d, email, password) })
}

// startBrowser begins a browser sign-in (build 2033): the
// session waits at the need_browser step with the authorize
// URL in its view until the app hands back the code the
// WebView intercepted, or the sign-in times out / is
// cancelled like any other.
func (r *signInRegistry) startBrowser() (signInView, error) {
	verifier, challenge, state, err := fxa.NewBrowserChallenge()
	if err != nil {
		return signInView{}, err
	}
	var idBytes [12]byte
	if _, err := rand.Read(idBytes[:]); err != nil {
		return signInView{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), signInTimeout)
	s := &signIn{
		view: signInView{
			ID:      hex.EncodeToString(idBytes[:]),
			Step:    stepBrowser,
			Message: "Sign in on Mozilla's page",
			AuthURL: fxa.BrowserAuthURL(challenge, state),
			Updated: time.Now(),
		},
		input:           make(chan string),
		cancel:          cancel,
		browserVerifier: verifier,
		browserState:    state,
		browserAnswer:   make(chan browserResult, 1),
	}
	r.mu.Lock()
	r.pruneLocked()
	r.sessions[s.view.ID] = s
	r.mu.Unlock()
	go s.runBrowser(ctx, r.d)
	return s.snapshot(), nil
}

// answerBrowser delivers the WebView's intercepted result.
func (s *signIn) answerBrowser(res browserResult) error {
	if s.snapshot().Step != stepBrowser {
		return errors.New("this sign-in is not waiting for the browser")
	}
	select {
	case s.browserAnswer <- res:
		return nil
	case <-time.After(5 * time.Second):
		return errors.New("this sign-in is not waiting for the browser")
	}
}

func (r *signInRegistry) get(id string) (*signIn, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	s, ok := r.sessions[id]
	return s, ok
}

func (r *signInRegistry) pruneLocked() {
	for id, s := range r.sessions {
		v := s.snapshot()
		if (v.Step == stepDone || v.Step == stepFailed || v.Step == stepCancelled) && time.Since(v.Updated) > signInRetention {
			delete(r.sessions, id)
		}
	}
}

func (s *signIn) snapshot() signInView {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.view
}

// Codes of signInView.ErrorCode.
const (
	signInNoAccount       = "no_account"            // no Firefox Account has the email
	signInWrongPassword   = "wrong_password"        // the password is wrong
	signInNoPassword      = "no_password"           // the account has none (Google or Apple sign-in)
	signInThrottled       = "too_many_attempts"     // FxA asks to wait
	signInUnblockRejected = "unblock_code_rejected" // the unblock code was refused
	signInWrongCode       = "wrong_code"            // the emailed code was refused
	signInWrongTOTP       = "wrong_totp"            // the authenticator code was refused
	signInTooManyCodes    = "too_many_codes"        // the sign-in gave up after wrong codes
	signInTimedOut        = "timed_out"             // nobody answered in time
	signInNetwork         = "network"               // Mozilla could not be reached
	signInDNS             = "dns"                   // the DNS servers failed, the system's is not used
	signInBlocked         = "blocked"               // Fastly's bot check refused the sign-in
	signInTokenBlocked    = "token_blocked"         // Fastly refused the final direct token exchange
)

var (
	errTooManyCodes       = errors.New("too many wrong codes; start the sign-in again")
	errSignInTimedOut     = errors.New("the sign-in timed out")
	errSignInTokenBlocked = errors.New("the final token request was refused")
)

// signInProblem is what went wrong with an answer or the sign-in.
type signInProblem struct{ code, text string }

func (s *signIn) set(step, message string, problem signInProblem, captcha string) {
	s.mu.Lock()
	s.view.Step, s.view.Message, s.view.Captcha, s.view.Updated = step, message, captcha, time.Now()
	s.view.Error, s.view.ErrorCode = problem.text, problem.code
	s.mu.Unlock()
}

// answer delivers input for the current "need_*" step.
func (s *signIn) answer(value string) error {
	step := s.snapshot().Step
	if !strings.HasPrefix(step, "need_") {
		return errors.New("this sign-in is not waiting for input")
	}
	select {
	case s.input <- value:
		return nil
	case <-time.After(5 * time.Second):
		return errors.New("this sign-in is not waiting for input")
	}
}

// ask publishes a step that needs input and waits for it; problem says
// why the previous answer was refused, if it was.
func (s *signIn) ask(ctx context.Context, step, message string, problem signInProblem, captcha string) (string, error) {
	s.set(step, message, problem, captcha)
	select {
	case value := <-s.input:
		s.set(stepWorking, "Checking", signInProblem{}, "")
		return value, nil
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.Canceled) {
			return "", errSignInCancelled
		}
		return "", errSignInTimedOut
	}
}

func (s *signIn) run(ctx context.Context, d *Daemon, email, password string) {
	defer s.cancel()
	accountID, err := s.signIn(ctx, d, email, password)
	s.finish(email, accountID, err)
}

// finish publishes a sign-in's outcome.
func (s *signIn) finish(email, accountID string, err error) {
	switch {
	case errors.Is(err, errSignInCancelled):
		s.set(stepCancelled, "Sign-in cancelled", signInProblem{}, "")
	case err != nil:
		logx.Warn("dashboard sign-in failed email=%s err=%s", logx.Email(email), fxa.Message(err))
		s.set(stepFailed, "The account was not added.", signInFailure(err), "")
	default:
		s.mu.Lock()
		s.view.AccountID = accountID
		s.mu.Unlock()
		s.set(stepDone, "Account added", signInProblem{}, "")
	}
}

// FxA errnos answered for a session whose sign-in is not confirmed yet:
// unverified account and unverified session.
const (
	fxaErrnoUnverifiedAccount = 104
	fxaErrnoUnverifiedSession = 138
)

// runBrowser completes a browser sign-in once the WebView
// hands back the code: state check, code exchange, account.
func (s *signIn) runBrowser(ctx context.Context, d *Daemon) {
	defer s.cancel()
	accountID, email, err := s.signInBrowser(ctx, d)
	if err == nil {
		s.mu.Lock()
		s.view.Email = email
		s.mu.Unlock()
	}
	s.finish(email, accountID, err)
}

// signInBrowser completes a browser sign-in once the WebView
// hands back the code: state check, code exchange, account.
func (s *signIn) signInBrowser(ctx context.Context, d *Daemon) (string, string, error) {
	var res browserResult
	select {
	case res = <-s.browserAnswer:
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.Canceled) {
			return "", "", errSignInCancelled
		}
		return "", "", errSignInTimedOut
	}
	if res.err != "" {
		return "", "", fmt.Errorf("Mozilla refused the sign-in: %s", res.err)
	}
	if res.state != s.browserState {
		return "", "", errors.New("the sign-in answer does not match this sign-in (state mismatch)")
	}
	if res.code == "" {
		return "", "", errors.New("the browser sign-in returned no code")
	}
	s.set(stepWorking, "Getting the account token", signInProblem{}, "")
	token, err := fxa.ExchangeAuthCode(ctx, res.code, s.browserVerifier)
	if err != nil {
		return "", "", err
	}
	if token.RefreshToken == "" {
		// The account store cannot hold an account without a
		// refresh token (Kumiho rejects this exchange too).
		return "", "", errors.New("Mozilla's answer carried no refresh token; the sign-in cannot be kept")
	}
	// The account's email comes from the FxA profile endpoint
	// (Kumiho's source); the id_token claim is only a fallback
	// for a profile call that fails outright.
	email, err := fxa.ProfileEmail(ctx, token.AccessToken)
	if err != nil || email == "" {
		email = fxa.EmailFromIDToken(token)
	}
	if email == "" {
		return "", "", errors.New("Mozilla's answer did not name the account (profile lookup failed)")
	}
	// No password exists for a browser account: the refresh
	// token is the credential, and when it stops working the
	// person signs in with the browser again.
	acc, err := d.addSignedInAccount(email, "", token)
	if err != nil {
		return "", "", err
	}
	return acc.ID, email, nil
}

func (s *signIn) signIn(ctx context.Context, d *Daemon, email, password string) (string, error) {
	ctx = fxa.WithCaptchaSolver(ctx, func(ctx context.Context, image string) (string, error) {
		return s.ask(ctx, stepCaptcha, "Firefox Accounts asks for a CAPTCHA. Type the characters shown.", signInProblem{}, image)
	})

	resp, err := fxa.Login(ctx, email, password)
	// Typed in another letter case than the account's: its own spelling from
	// here on (the unblock code, the messages, the stored account).
	email = fxa.SignedInEmail(email, resp, err)
	var problem signInProblem
	for attempt := 0; fxa.Errno(err) == fxa.ErrnoRequestBlocked && attempt < maxCodeAttempts; attempt++ {
		if attempt == 0 {
			if sendErr := fxa.SendUnblockCode(ctx, email); sendErr != nil {
				return "", sendErr
			}
		} else {
			problem = signInProblem{signInUnblockRejected, "That unblock code was not accepted. Check it against the latest email from Mozilla and try again."}
		}
		code, askErr := s.ask(ctx, stepUnblockCode, fmt.Sprintf("Firefox Accounts blocked this sign-in as unusual and emailed an unblock code to %s. Enter it.", email), problem, "")
		if askErr != nil {
			return "", askErr
		}
		resp, err = fxa.LoginWithUnblockCode(ctx, email, password, code)
		email = fxa.SignedInEmail(email, resp, err)
	}
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	s.view.PasswordAccepted = true
	s.mu.Unlock()

	if !resp.Verified {
		if err := s.verify(ctx, email, resp); err != nil {
			return "", err
		}
	}

	s.set(stepWorking, "Getting the account token", signInProblem{}, "")
	token, err := fxa.OAuthTokenDirect(ctx, resp.SessionToken)
	if err != nil {
		if errors.Is(err, fxa.ErrChallengeBlocked) {
			return "", fmt.Errorf("%w: %w", errSignInTokenBlocked, err)
		}
		return "", err
	}
	// The sign-in session is not needed once the tokens exist; left alive
	// it shows as "unknown" in the account's connected services.
	if err := fxa.DestroySession(ctx, resp.SessionToken); err != nil {
		logx.Warn("ending the sign-in session failed email=%s err=%s", logx.Email(email), logx.Err(err))
	}
	acc, err := d.addSignedInAccount(email, password, token)
	if err != nil {
		return "", err
	}
	return acc.ID, nil
}

// verify completes the sign-in confirmation FxA asks for.
func (s *signIn) verify(ctx context.Context, email string, resp *fxa.LoginResponse) error {
	if resp.VerificationMethod == "email" {
		if _, err := s.ask(ctx, stepEmailLink, fmt.Sprintf("Open the confirmation link sent to %s, then continue.", email), signInProblem{}, ""); err != nil {
			return err
		}
		return nil
	}
	step, message, verifyCode := stepEmailCode, fmt.Sprintf("Enter the verification code sent to %s.", email), fxa.VerifySession
	if resp.VerificationMethod == "totp-2fa" {
		step, message, verifyCode = stepTOTP, "Enter the code from your authenticator app.", fxa.VerifyTOTP
	}
	var problem signInProblem
	for rejected := 0; rejected < maxCodeAttempts; {
		code, err := s.ask(ctx, step, message, problem, "")
		if err != nil {
			return err
		}
		err = verifyCode(ctx, resp.SessionToken, strings.TrimSpace(code))
		switch ctx.Err() {
		case context.Canceled:
			return errSignInCancelled
		case context.DeadlineExceeded:
			return errSignInTimedOut
		}
		if err == nil {
			return nil
		}
		if wrong := codeProblem(err, step == stepTOTP); wrong.code != "" {
			rejected++
			problem = wrong
			continue
		}

		// Keep the same FxA session for another submission after a temporary
		// failure. The sign-in deadline still applies while waiting for input.
		failure := signInFailure(err)
		status := fxa.HTTPStatus(err)
		switch {
		case failure.code == signInBlocked:
			problem = signInProblem{signInBlocked, "Mozilla's security check blocked code verification. Try again."}
		case failure.code == signInNetwork, failure.code == signInDNS:
			problem = failure
		case failure.code == signInThrottled:
			return err
		case status >= 500 && status < 600:
			problem = signInProblem{"", "Mozilla could not verify the code right now. Try again."}
		case fxa.Errno(err) == 107: // invalid input format
			problem = signInProblem{"", "Enter only the digits of the verification code and try again."}
		default:
			return err
		}
	}
	return errTooManyCodes
}

// codeProblem identifies a rejected verification code and explains it.
func codeProblem(err error, totp bool) signInProblem {
	if !errors.Is(err, fxa.ErrTOTPRejected) {
		switch fxa.Errno(err) {
		case 105, 152, 183: // invalid verification code, invalid TOTP code, invalid or expired confirmation code
		default:
			return signInProblem{}
		}
	}
	if totp {
		return signInProblem{signInWrongTOTP, "Wrong code. Enter the code the authenticator app shows now."}
	}
	return signInProblem{signInWrongCode, "Wrong or expired code. Use the code from the latest email from Mozilla; an older code stops working when a new one is sent."}
}

// signInFailure explains why a sign-in failed.
func signInFailure(err error) signInProblem {
	switch fxa.Errno(err) {
	case 102:
		return signInProblem{signInNoAccount, "No Firefox Account exists for this email."}
	case 103:
		return signInProblem{signInWrongPassword, "Incorrect password."}
	case 114:
		return signInProblem{signInThrottled, "Too many attempts. Wait a while and try again."}
	case 210: // UNABLE_TO_LOGIN_NO_PASSWORD_SET: made with Google or Apple sign-in
		return signInProblem{signInNoPassword, "This account has no password: it was made with Google or Apple sign-in. Set one on accounts.firefox.com (Forgot password), then sign in with it."}
	case 127:
		return signInProblem{signInUnblockRejected, "The unblock code was not accepted."}
	}
	switch {
	case errors.Is(err, errTooManyCodes):
		return signInProblem{signInTooManyCodes, "Too many wrong codes. Start the sign-in again."}
	case errors.Is(err, errSignInTimedOut):
		return signInProblem{signInTimedOut, "The sign-in took too long. Start it again."}
	case errors.Is(err, errSignInTokenBlocked):
		return signInProblem{signInTokenBlocked, "Mozilla did not complete the final step of adding the account (HTTP 406)."}
	case errors.Is(err, fxa.ErrChallengeBlocked):
		return signInProblem{signInBlocked, "Mozilla's security check refused this sign-in from here. Sign in with the browser in the Firefox VPN app instead."}
	case fxa.HTTPStatus(err) == http.StatusTooManyRequests:
		return signInProblem{signInThrottled, "Too many attempts. Wait a while and try again."}
	}
	if errors.Is(err, resolver.ErrServersOnly) {
		// BUILD 2063 (H-2/OQ-4): name the egress problem and the
		// working route — on a filtered network the FxA hosts
		// may be unreachable direct, and the bootstrap donor
		// (Settings, Mozilla bootstrap via V2Ray) is the way in.
		return signInProblem{signInDNS, "DNS did not answer, so Mozilla's account server could not be reached from this network. Turn on the system DNS in Settings, or set Mozilla bootstrap to V2Ray in Settings and sign in again."}
	}
	if code := proxy.FailureCode(err); code == proxy.FailureNoNetwork || code == proxy.FailureUnreachable || fxa.HTTPStatus(err) == http.StatusRequestTimeout {
		return signInProblem{signInNetwork, "Mozilla's account server could not be reached from this network (" + fxa.Message(err) + "). If this network filters Mozilla, set Mozilla bootstrap to V2Ray in Settings (or connect V2Ray first) and sign in again."}
	}
	return signInProblem{"", fxa.Message(err)}
}
