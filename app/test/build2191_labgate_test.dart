// Build 2191 — strict analysis of 2190, findings
// SA-1..SA-3 (the Lab gate's three remaining holes):
//
// SA-1 (Medium): the native-marker heartbeat rode the
// Xray session poll, which does not run during a
// disconnected sweep — 30 minutes into exactly that
// run the marker read stale and the widget / QS tile /
// notification gates lifted mid-run. Fix: a run-owned
// heartbeat timer armed synchronously at run start
// with NO session-state precondition (the disconnected
// start is the case this lock pins, not just the
// heartbeat text), cancelled in the run's finally on
// every exit path before the marker clears.
//
// SA-2 (Low): the marker was set only after the
// run-start snapshot await, leaving a sub-second
// ungated window for native taps. Fix: pre-marker
// sample, marker, post-marker snapshot, then a
// seq/session-unchanged re-check (plus external
// engine, connect-in-flight and cancel) that aborts
// honestly before any sweep.
//
// R2191-1 (2191 review Low, SA-2 narrowed not
// closed): a tap landing before the pre-marker
// read entered the baseline, and a tap invisible at
// the snapshot through service-start lag passed
// every abort leg; the lock also did not pin the
// externalBefore capture timing (moving it after
// the snapshot passed). Fix: the marker is set
// FIRST (awaited, first await of the run, before
// any sample), externalBefore is captured
// immediately after it, then two reads across a
// settle must agree on seq/session identity and
// external state before sweeping — a just-landed
// tap shows as change or connecting and aborts; a
// pre-existing stable borrowed session proceeds.
// The chain below pins marker, capture, both reads
// and the settle adjacently, so any reordering —
// including the reviewer's capture-after-snapshot
// mutation — breaks it.
//
// R2191-1 round 2 (re-review Low): marker-first +
// settle still judged the external leg on the
// poll-cached Mozilla phase (30 s heartbeat
// unfocused, refresh swallowable by an in-flight
// poll), so a widget/QS tap executing turnOn just
// before the marker could stay invisible past both
// reads and land mid-sweep. Closed with BOTH
// layers: (1) native — CoreService re-checks the
// marker at turnOn execution AND at service-start
// execution (the async command can land after the
// marker), standing down (open app, undo the
// start, no claim) for every non-Dart start; the
// one Dart-initiated turnOn is origin-stamped,
// Dart having already cancelled/stood down behind
// its own gate. (2) Dart — an unswallowable fresh
// core-status read before the external capture and
// again after the settle; a failed fresh read
// aborts fail-closed. Chains below pin both
// layers adjacently plus the start-entry census,
// so dropping either native check, capturing from
// cache, or dropping the post-settle fresh read
// breaks them.
//
// R2191-1 round 3 (round-3 review Low): the fresh
// phase flips asynchronously in the Go supervisor
// goroutine, so a pre-marker tap fully landed (TUN
// up) could read phase-off in both fresh reads and
// land mid-sweep; mirror: a session adopted as
// borrowed while its service command was still
// undelivered was killed by the stand-down undo.
// Fix: the synchronously-set native on-state
// (CoreService.on / isOn()) is read beside each
// fresh phase and judged in the abort legs (change
// aborts, stable-on is borrowed), and the marker's
// run-start set snapshots the pre-marker session's
// on-since so the stand-down adopts that session's
// first delivery, stands a duplicate down without
// undo/churn, and undoes only post-marker starts.
//
// R2191-3 (Low): AndroidCore.setMode's proxy-to-VPN
// cycle ran setOn(false) + stamped setOn(true)
// ungated from Settings, falsifying the origin
// stamp's premise, and the start-entry census was
// file-scoped. Fix: setMode is gated inside
// AndroidCore (user cancels the run, automatic
// stands down), and the census below is whole-tree
// (turnOn callers, dartInitiated stamps, manifest
// exported, Dart setMode/setOn entries, shell
// initState wiring placement).
//
// R2191-4 (Low): refreshFresh's 20 s bound covered
// only the wait; its own refresh could run ~90 s
// more, twice at run start, cancel latch unjudged.
// Fix: the deadline bounds the whole refreshFresh
// and it returns when the generation advances; the
// run start's whole fresh phase shares one 20 s
// deadline and every read races it and the latch.
//
// R2191-1 round 4 (round-4 review Low): the adopted
// fall-through still LANDED mid-sweep when the
// undelivered pre-marker command executed after the
// baseline (claim displacing a second borrowed
// session, no cancel), and stable-on Mozilla in a
// non-running phase was invisible to the borrow /
// restore / pre-dial vetoes. Fix: the adoption is a
// user connect landing — it advances the Lab
// user-stop sequence before the claim, so delivery
// before the baseline reads is absorbed in the
// baseline snapshot and delivery after it cancels
// the run honestly (per-probe / phase checks,
// verdicts drop; the already-adopted duplicate leg
// is unchanged); and every veto consults the native
// on-state beside the phase, fail-closed on a
// failed read.
//
// R2191-3 round 4 (round-4 review Low): the
// automatic setMode gate was check-then-await (a
// run starting during the defaults channel call was
// cycled over), and the whole-tree census pinned
// spellings, not entries (positional / alias-import
// start entries passed; .java, other VpnService
// manifest blocks and new-file notification actions
// were outside it). Fix: automatic setMode is
// serialized against run starts (in-flight flag in
// the run-start refusal), re-checks after every
// await and before every cycle leg, and the native
// handler + queued reconnect stand down at
// execution while the marker is fresh (defaults
// retry next launch preserved); the census below
// is regex/import-aware over .kt + .java, pins
// every turnOn call shape, every VpnService
// manifest block's exported pin, and addAction
// whole-tree.
//
// R2191-1 round 5 (round-5 review Low): landing was
// judged everywhere except the restore dial (its
// post-dial sample ignored the LAB sequence and the
// on-state), the seq advance itself was unproven (a
// corrupt file coerced -1 -> 0 -> 1, invisible at any
// baseline >= 1; a failed write claimed anyway), and
// revoke-class session deaths advanced nothing. Fix:
// the post-dial test judges the native-stop advance
// and an on-state re-read with the same stop/cancel
// consequence (journal only over a proven-standing
// restore); the note returns proven-advance (write +
// re-read > readable previous; unreadable previous
// writes nothing, never coerced) and the adopted
// fall-through stands down with the turnOff undo
// when unproven; every VpnService onRevoke notes a
// marker-gated advance before its teardown.
//
// R2191-3 round 5 (round-5 review Low): the census
// still passed component-name / split-extra /
// service-alias / legacy-addAction / split-channel
// start entries and read src/main only. Fix: the
// census below counts startService /
// startForegroundService / bindService /
// ComponentName / PendingIntent.get* / putExtra
// whole-tree over main+debug+profile with exact
// allowlists, pins <service-alias> absence and the
// exact manifest set (library manifests included),
// addAction in any form, and the Dart channel
// surface ('setOn' literal once, no split-string
// invoke, MethodChannel/invokeMethod exact).
//
// R2191-1 round 6 (round-6 review Low): an unproven
// seq advance was ignored by the shade/revoke callers
// (invisible on write failure; a corrupt/MAX seq was
// a permanent brick — nothing repaired it), and a
// session death without onRevoke (engine process
// kill, Mozilla proxy core death) advanced nothing.
// Fix: repair/reset corrupt/MAX to 0 only with no
// fresh marker (run-start set before the marker
// lands, shell-start clear — never heartbeat, never
// under a live baseline); judge external
// disappearance per probe against the run-start
// baseline (active / on-state / VPN transport gone
// or unreadable cancels honestly).
//
// R2191-3 round 6 (round-6 review Low): the census
// still passed invokeListMethod/invokeMapMethod
// split-string channel entries, native reflection
// (Class.forName/getMethod/invoke/bind*Service/
// putExtras/putBoolean), and plugin-src start
// entries; receiver/activity-alias/provider
// exported was unpinned and AAR merged manifests
// unexamined. Fix: census below.
//
// R2191-1 round 7 (round-7 review Low): the
// disappearance judge read three OR booleans — a
// proxy-only Psiphon underlay death hid up to
// 120 s behind the chain TUN (transport held by
// Xray, Dart cache connected until snapshot
// stale-demotion, no fresh read for non-Mozilla
// engines; dual-presence OR masking the same
// root), and a transport-only foreign VPN was
// borrowed for the sweep then false-graded the
// real check (prepare() failures, no journal).
// Fix: per-engine snapshot baseline at run start
// (presence + sinceMs identity + process
// liveness + publishedAt age, Bridge gaining the
// republish heartbeat it never had), judged per
// probe past the republish threshold; begin /
// post-borrow / restore / pre-dial / post-dial
// veto transport-up with no Ember owner (and a
// baselined engine) like bridgeRunning, refused
// candidates unverified and named in the journal.
//
// R2191-1 round 8 (round-8 review Low):
// kill-switch holds were invisible to the snapshot
// present leg and misjudged by the foreign owner
// legs (Xray/AWG hold silently displaced, other
// holds named another app's VPN), and an internal
// reconnect / absent-at-baseline auto-landing
// moved no judged leg. Fix: present includes
// killSwitchHeld (Psiphon/Lantern/UR republish
// while held like Bridge), sample.killSwitchHeld
// vetoes begin/post-borrow/restore/pre-dial/
// post-dial like paused (protection refused over,
// never dropped), snapshot presence vetoes named
// as another engine at the same five points,
// snapshots + on-state read per probe regardless
// of baseline with absent->present appearance,
// active/on/connecting/hold flips cancelling, and
// connected/ready + connectGen in the identity.
//
// R2191-3 round 8 (round-8 review Low): census
// still passed Dart adjacent-literal/escape
// channel names, native constructor reflection,
// gradle string-invoke/spaced/add shapes and
// spaced settings includes, and attributed
// intent-filters. Fix: census below.
//
// R2191-3 round 7 (round-7 review Low): the
// census still passed Dart variable /
// simple-interpolation channel names,
// Function.apply, String.fromCharCodes and
// binaryMessenger.send entries, native plural /
// MethodHandles reflection, and gradle
// runtimeOnly/api/sourceSets/settings-include,
// exported intent-filter and outside-libs AAR
// entries. Fix: census below.
//
// R2191-1 round 9 (round-9 review Low): appearance
// was judged for the snapshot engines only — a
// foreign transport appearing mid-sweep (and the
// Xray-death/foreign-rise swap), a Mozilla
// waiting->running or OpenVPN/WARP/MASQUE landing
// masked by the active OR, an OpenVPN kill-switch
// hold, and a snapshot landing after the marker but
// before the first snapshot read all moved no leg.
// Fix: transport flip + foreign-owner appearance +
// running/bridge/paused/sinceMs flips per probe;
// per-engine state identity (Mozilla phase,
// WARP/MASQUE) beside the OR; OpenVPN in the
// snapshot set (main-process direct read, present
// incl. held, connectGen setters, named another
// engine); pre-marker comparator reads (states +
// snapshots + sample) compared post-settle, so a
// landing/reconnect/hold in the marker/fresh window
// aborts instead of baselining.
//
// R2191-3 round 9 (round-9 review Low): census still
// passed Dart literal-transform channel names
// ('setXn'.replaceFirst('X','O')), native field
// reflection (getField/getFields/.fields), gradle
// one-line dependencies{}/inline string-invoke/
// variable configuration/include shapes, and a
// swapped manifest Application class. Fix: census
// below (first-argument closing-quote follow pin,
// field-reflection zero, anywhere-on-a-line gradle
// extraction + variable-config refusal, application
// tag + meta-data/property exact).
//
// R2191-1 round 10 (round-10 review Low):
// identity-by-class saturated under a borrowed
// baseline — a foreign-to-foreign swap kept
// transport up, and Mozilla's phase-only state
// (stale-cache alias at run start, reconnect
// flip-flop / server switch preserving running)
// moved no leg. Fix: transport owner/session
// identity in the sample + baseline, judged per
// probe and across the start window; Mozilla
// session identity (phase/state-since/upstream/
// country/city/transport/started/sleeping/exit/
// selection) in the external states plus the
// native on-since/connect-generation identity
// (pre-marker comparator, post-settle, per
// probe); the pre-marker comparator is fresh
// with externalActive/on-state comparators, so a
// waiting->running landing in the window aborts.
//
// R2191-3 round 10 (round-10 review Low): census
// still passed gradle dependencies injected from
// root/settings (subprojects/allprojects/
// beforeProject) or an unlisted app configuration
// (coreLibraryDesugaring), a settings projectDir
// redirect, and manifest uses-permission/
// uses-feature/queries/component-attribute
// changes. Fix: census below (all-config
// extraction in all three gradle files, every
// call in the app dependencies block exact,
// dependencies/projectDir/beforeProject shapes
// pinned, permission/feature/queries/component
// opening tags exact whole).
//
// R2191-1 round 11 (round-11 review Low):
// identity named the TUN/session, not the egress
// behind it — an in-session foreign egress switch
// reusing the TUN (and an absorbed underlying
// handover), a Mozilla idle sleep+wake pair for
// the same server between probes, and a
// proxy-mode tap landing in the snapshot/sample/
// fresh window before the states comparator all
// moved no leg. Fix: the transport identity
// carries the underlying physical path (default
// network + validated non-VPN internet networks;
// the platform exposes no other app's underlying/
// egress identity — the limit is stated in
// ConnectWidget), judged per probe like the TUN
// identity; the core status carries a
// sleep<->wake generation (bumped on falling
// asleep and on controller install) inside the
// Mozilla identity string, judged per probe; and
// the on-state/identity comparator pair is read
// FIRST, before snapshot/sample/fresh, judged
// against the post-settle pair.
//
// R2191-3 round 11 (round-11 review Low): census
// still passed gradle repositories/maven/plugins/
// id substitution in all three files, a wrapper
// distributionUrl swap, manifest root attributes
// and profileable/path-permission/
// grant-uri-permission/attribution children, and
// a DependencyHandler::add method-reference with
// a char-array configuration name. Fix: census
// below (repositories/maven/plugins/id exact in
// all three gradle files, wrapper properties
// whole, manifest root exact + the four child
// tags zero, ::/DependencyHandler/char-array
// shapes zero).
//
// R2191-1 round 12 (round-12 review Low): the
// underlying segment names the validated SET, not
// the underlay in use (roam inside the set /
// handover over unvalidated underlays invisible),
// its comment overclaimed the handover scope, and
// the residual reached the user with no caveat;
// Mozilla's internal session replacement in proxy
// mode (Reconnect / rebuild redial / pass-renewal
// swap, same server) moved no leg. Fix: comment
// scope corrected to set-changing handovers,
// unvalidated networks deliberately not included
// (standby/captive appearance would false-cancel;
// stated in ConnectWidget), a fixed-string journal
// caveat when the run borrows a foreign transport
// baseline, a session generation bumped at the
// swapSession choke point carried in the core
// status into the Mozilla identity string, and
// networkChangedAt in that string — both judged
// per probe and across the run-start window by
// the external-states compare.
//
// R2191-3 round 12 (round-12 review Low): census
// still passed arbitrary top-level gradle code, an
// unread gradle.properties, and a debug/profile
// <application> surface. Fix: census below (the
// three gradle files + gradle.properties pinned
// whole by SHA-256, debug/profile application
// element absent).
//
// R2191-1 round 13 (round-13 review Low): the
// session generation names the managed session,
// not the pooled sessions inside it — a slot
// retire/replenish or a fallback serve moved no
// leg, h1 dials fresh per tunnel with no caveat,
// and the foreign-transport caveat gate was
// narrower than its residual (beside a snapshot
// hold / active proxy-mode Mozilla, and borrowed
// Mozilla itself, got no caveat). Fix: a pool-slot
// generation bumped on replenish-install and on
// fallback serve (not per h1 dial, not on routine
// serving), carried pool_slot_generation status->
// model->Mozilla identity beside session
// generation, judged per probe and across the
// run-start window; the caveat gate widened to a
// transport beside a snapshot hold / borrowed
// Mozilla (conditional wording — Dart cannot name
// the owner) and a borrowed-Mozilla note naming
// the pool generation + h1 fresh-per-tunnel churn.
//
// R2191-3 round 13 (round-13 review Low): census
// still passed a subproject gradle.properties
// (android/app/gradle.properties, absent), the
// referenced-but-unread proguard-rules.pro, and
// debug/profile non-code source sets (res/assets/
// jniLibs/java resources). Fix: census below
// (gradle.properties file set exact + app one
// absent, proguard-rules.pro whole by SHA-256,
// debug/profile file set exact — manifest only).
//
// R2191-1 round 14 (round-14 review Low): the
// pool-slot generation bumped on a fallback
// SERVE, not on the affinity move / slot emptying
// before it — an unserved failure (or a nil /
// retired-slot skip) changed which slot serves
// later probes with no leg until replenish
// installed, and the pool comment's nil-skip
// claim was false for the unserved case; the
// widened caveat still excluded a foreign
// transport beside a connected proxy-only
// Psiphon / WARP / MASQUE, and the Mozilla note
// overclaimed (generation claim false for the
// unserved leg, h1 churn named on h2/h3 too).
// Fix: retireSlot bumps when it actually empties
// a slot (atomically under mu before retire(),
// so no retire window), the serve leg is
// suppressed when the call retired a slot (exact
// counts: retire+serve 1, saturation+retire+serve
// 1, unserved failure 1, nil-skip / double-retire
// 0, replenish install +1); the caveat gates on
// any baselined transport not proven Ember-owned
// (Xray session/hold, Bridge claim, WARP/MASQUE
// TUN are the only proven owners); the Mozilla
// note names the proven generation events and
// the h1 churn conditionally.
//
// R2191-3 round 14 (round-14 review Low): census
// still passed the referenced-but-unread
// local.properties / key.properties, unpinned
// gradlew / gradlew.bat / gradle-wrapper.jar
// content, and debug/profile manifest content
// beyond the pinned surface (queries / top-level
// meta-data). Fix: census below (property KEY
// sets pinned — values machine-local, never read
// into an assertion; absent file handled for CI —
// wrapper scripts + jar whole by SHA-256,
// debug/profile queries/meta-data absent).
//
// R2191-1/R2191-3 round 16 (round-16 review Lows):
// (a) the pool-slot generation bumped at the
// fallback SERVE, so a mismatch tunnel going
// unserved moved affinity unbumped, an
// emptied-then-mismatch call spanning the baseline
// had its second move suppressed by the
// pre-baseline emptying, and a concurrent probe
// could start on the moved affinity before the
// serve bump. Fix: bump at the affinity move
// itself (setClientFallback / rememberClientSlot,
// under mu with the assignment), the emptying
// bumps only when the leg's move did not
// (accounted), the serve bumps only when the call
// bumped nothing yet and the serve moved nothing
// — exact counts, no double, every distinct move
// bumps. (b) the caveat gate suppressed on
// bridgeRunning, a cross-process claim file (a
// killed :bridge leaves it; snapshot demotes to
// absent after 30 s), so a foreign TUN beside the
// stale claim suppressed indefinitely. Fix: drop
// the suppression like the round-15 tunRunning
// leg; conditional wording stands. Census:
// pubspec_overrides.yaml absent, plugins-deps
// full path shape (pub-cache suffix, root/entry
// key sets, cross-checked against package_config
// pubCache), .dart_tool/package_config.json
// semantic set exact when present, pubspec
// top-level + flutter section exact
// (workspace/resolution/assets/fonts).
//
// R2191-1/R2191-3 round 17 (round-17 review
// Lows): (a) the caveat's last suppression legs,
// running / killSwitchHeld, clear only after
// async revoke teardown (queued stopTunnel;
// clears after stopUnderlay + stopProcesses, no
// try/finally; AWG reads a backend snapshot), so
// a foreign TUN beside a tearing-down Ember
// session suppressed the note. Fix: drop both
// suppressions — proven owners are none, the
// conditional note fires beside any baselined
// transport, Ember's own included. Census: the
// generated-file prefix was shape-only in both
// files, so a consistent pubCache/flutterRoot
// prefix swap (or plugins-deps alone with
// package_config absent) passed exact. Fix:
// anchor the prefix — pubCache is exactly
// $PUB_CACHE or $HOME/.pub-cache, flutterRoot
// exactly $FLUTTER_ROOT, a $HOME toolchain
// suffix, or the CI runner toolcache — in both
// generated-file pins.
//
// R2191-1/R2191-3 round 18 (round-18 review
// Lows): (a) transport ABSENCE was a catch-
// default — vpnTransportUp returns false on the
// ConnectivityManager failures the identity
// marks 'unreadable', and every Dart judge
// required the boolean, so a persistent failure
// beside a foreign TUN baselined no-transport,
// no caveat, no cancel. Fix: 'unreadable' acts
// regardless of the boolean at every judge —
// _labSampleFailed fails the sample (run-start
// abort, per-probe cancel, begin/borrow/
// restore/pre/post-dial vetoes, prep/judge/
// settle/fetch/teardown all refuse/veto/cancel
// through it), the run-start abort leg, the
// per-probe identity leg and the caveat gate
// are each boolean-free. (b) the flutterRoot
// anchor admitted any $HOME/.../toolchain/
// flutter (in-app-tree planted toolchain
// included) and any toolcache middle. Fix:
// repo-relative ../../toolchain/flutter +
// exact HOME shapes only, toolcache middle a
// single version-shaped segment, in-app-tree
// root never anchors — behavior matrix pinned
// in the round-18 group.
//
// R2191-3 round 19 (round-19 review Low, the
// last remaining): the flutterRoot place anchor
// closed, but android/local.properties VALUES
// were never read — the key-set pin dropped
// them while the settings gradle includeBuilds
// flutter.sdk's flutter_tools gradle, so a
// redirect to the in-app-tree planted toolchain
// round 18 banned passed every pin. Fix: the
// three path values are judged as places,
// decoded as java.util.Properties.load decodes
// them, compared in memory and never printed —
// flutter.sdk through the existing
// _flutterRootAnchored place check, sdk.dir /
// cmake.dir against recorded exact HOME /
// repo-toolchain / CI shapes; in-app-tree and
// relative places never anchor, env-exact
// included; absent file / absent sdk.dir /
// cmake.dir handled for CI. Behavior matrix
// pinned in the round-19 group.
//
// Build 2192: the DPI Lab real check no longer
// borrows/opens the TUN — each held candidate is
// graded by a full-page fetch through its own
// throwaway core over loopback SOCKS
// (xraySocksPathFetch / xrayLiveSocksFetch).
// beginRealPathPhase only refuses foreign-VPN /
// unreadable / stop-advanced / cancelled and sets
// phase flags+journal+notify; endRealPathPhase
// clears flags; no disconnect/connecting/restore/
// test-session. The borrow/restore/pre/post-dial
// veto locks below are PIN REPLACED with
// new-shape locks (foreign + unreadable refused
// at begin, phase never setOn/disconnect/
// connecting, deleted borrow symbols absent);
// census/SA-1/judge counts are PIN UPDATED with
// recomputed exact values. Sweep stand-down /
// marker / census guarantees are unchanged in
// intent.
//
// Build 2192 adversarial fixes (PIN UPDATED
// below): begin's foreign refusal is simplified
// — ANY transport not owned by an Ember Xray/
// Bridge session refuses, external/baseline no
// longer exempt; realPathCheck re-validates at
// its head per candidate (native stop seq,
// network fingerprint, state sample failed/
// foreign); endRealPathPhase stops an unowned
// zapret proxy; the run finally clears the
// phase flags. Counts recomputed exact:
// _labSampleFailed 8->9, _labEngineBaseline
// 7->6, vpnTransportUp && 2->3, check sample
// 0->1.
//
// SA-3 (Low): the budget-tick and screen-off automatic
// disconnects were gated at enqueue, not execution —
// a Lab run starting during the serializer wait got
// its session stopped mid-run with no cancel. Fix:
// an origin discriminator (labStandDown, only those
// two timers) re-checked inside _disconnectMode at
// execution; own-attempt automatic cleanups (chain
// landing above all) still stop their own attempt.

import 'dart:convert';
import 'dart:io';

import 'package:firefox_vpn/xray/sha256.dart';
import 'package:flutter_test/flutter_test.dart';

String _src(String rel) => File(rel).readAsStringSync();

const _controllerPath = 'lib/xray/xray_controller.dart';
const _shellPath = 'lib/ui/ember/ember_shell.dart';

/// Nesting-aware comment strip (2189/2190 lock
/// precedent): commented-out code can never satisfy a
/// shape lock.
String _code(String src) {
  final out = StringBuffer();
  var depth = 0;
  var i = 0;
  while (i < src.length) {
    if (depth > 0) {
      if (src.startsWith('/*', i)) {
        depth++;
        i += 2;
      } else if (src.startsWith('*/', i)) {
        depth--;
        i += 2;
      } else {
        if (src[i] == '\n') out.write('\n');
        i++;
      }
    } else if (src.startsWith('/*', i)) {
      depth = 1;
      i += 2;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] != '\n') {
        i++;
      }
    } else if (src[i] == '"' || src[i] == "'") {
      final quote = src[i];
      final triple = src.startsWith(quote * 3, i);
      final end = triple ? quote * 3 : quote;
      var j = i + end.length;
      while (j < src.length) {
        if (!triple && src[j] == '\\') {
          j += 2;
          continue;
        }
        if (src.startsWith(end, j)) {
          j += end.length;
          break;
        }
        if (!triple && src[j] == '\n') break;
        j++;
      }
      out.write(src.substring(i, j));
      i = j;
    } else {
      out.write(src[i]);
      i++;
    }
  }
  return out.toString();
}

String _flat(String src) => _code(src).replaceAll(RegExp(r'\s+'), ' ');

String _region(String src, String start, String end) {
  final code = _code(src);
  final at = code.indexOf(start);
  if (at < 0) throw StateError('missing $start');
  final until = code.indexOf(end, at);
  if (until <= at) throw StateError('missing $end after $start');
  return code.substring(at, until).replaceAll(RegExp(r'\s+'), ' ');
}

int _count(String region, String needle) => needle.allMatches(region).length;

void _before(String region, String first, String second) {
  final a = region.indexOf(first);
  final b = region.indexOf(second);
  expect(a, greaterThanOrEqualTo(0), reason: 'missing: $first');
  expect(b, greaterThan(a), reason: '$first must precede $second');
}

/// Build 2191 (R2191-3): whole-tree census helpers —
/// the round-2 census named four Kotlin files, so a
/// new stamped caller in any other file passed every
/// pin. These read EVERY .kt / .dart file under the
/// tree (comment-stripped, flattened), keyed by
/// path, so a new start entry anywhere breaks the
/// exact counts below.
Map<String, String> _tree(String root, String ext) {
  final out = <String, String>{};
  for (final e in Directory(root).listSync(recursive: true)) {
    if (e is File && e.path.endsWith(ext)) {
      out[e.path] = _flat(e.readAsStringSync());
    }
  }
  return out;
}

int _treeCount(Map<String, String> tree, String needle) =>
    tree.values.fold(0, (sum, src) => sum + _count(src, needle));

List<String> _treeFilesWith(Map<String, String> tree, String needle) => [
  for (final e in tree.entries)
    if (e.value.contains(needle)) e.key,
]..sort();

/// Build 2191 (R2191-3 round 4): the census pins
/// ENTRIES, not spellings. A positional
/// `CoreService.turnOn(context, true)`, an
/// alias-imported `turnOn(c, true)` and a Dart
/// `c.setOn(v)` all passed the round-3 substring
/// counts. These helpers census by regex over the
/// whole native tree (.kt AND .java — the 3 .java
/// files sat outside the round-3 root) and the
/// whole Dart tree, so any of those shapes, in any
/// file, breaks an exact count or the exact
/// call-shape list below.
Map<String, String> _treeExts(String root, List<String> exts) {
  final out = <String, String>{};
  for (final e in Directory(root).listSync(recursive: true)) {
    if (e is File && exts.any(e.path.endsWith)) {
      out[e.path] = _flat(e.readAsStringSync());
    }
  }
  return out;
}

/// Build 2191 (R2191-3 round 5): the census root was
/// src/main only — a start entry in src/debug or
/// src/profile (manifest-only today) sat outside
/// every count. All three shipped source sets are
/// censused; src/test is unit-test code, never
/// shipped, and stays out.
Map<String, String> _nativeTree() => {
  ..._treeExts('android/app/src/main', ['.kt', '.java']),
  ..._treeExts('android/app/src/debug', ['.kt', '.java']),
  ..._treeExts('android/app/src/profile', ['.kt', '.java']),
};

/// Build 2191 (R2191-3 round 17): generated-file
/// prefix anchors. Rounds 15/16 pinned the
/// pub-cache / flutter suffix shapes and
/// cross-checked the two generated files against
/// each other, so a CONSISTENT prefix swap
/// (file:///attacker/.pub-cache +
/// file:///attacker/flutter, plugin paths under
/// /attacker/.pub-cache/...) satisfied every pin,
/// and plugins-deps alone passed on suffix shape
/// when package_config was absent. The prefix is
/// now anchored to the test environment itself:
/// pubCache is exactly $PUB_CACHE (the cache dir
/// pub itself would use) or $HOME/.pub-cache;
/// flutterRoot is exactly $FLUTTER_ROOT, a $HOME
/// toolchain suffix ($HOME/flutter,
/// $HOME/toolchain/flutter, or
/// $HOME/.../toolchain/flutter — the local
/// checkout shape), or the CI runner toolcache
/// ($RUNNER_TOOL_CACHE/flutter/.../flutter, the
/// subosito/flutter-action install shape; the
/// /opt/hostedtoolcache spelling is that same
/// root on GitHub-hosted Linux). Anything else —
/// an attacker prefix in either file or both —
/// is unanchored and breaks the pin. Env values
/// are compared, never printed.
/// Round 18: the $HOME/.../toolchain/flutter leg
/// was a suffix, not a place — any depth/name
/// under HOME anchored, a planted
/// toolchain/flutter inside the app tree itself
/// included, and the toolcache middle was
/// unbounded. flutterRoot is now exactly
/// $FLUTTER_ROOT, the repo-relative toolchain
/// (../../toolchain/flutter from the app cwd —
/// today's local shape), an exact HOME shape
/// ($HOME/flutter or $HOME/toolchain/flutter,
/// no .+ middle), or a toolcache root whose
/// middle is a SINGLE version-shaped segment
/// (`flutter/<version>/flutter`). A root inside
/// the app tree never anchors, env included.
String _normPath(String p) =>
    p.replaceAll('\\', '/').replaceAll(RegExp(r'/+$'), '');

String? _envPath(String name) {
  final v = Platform.environment[name];
  if (v == null || v.trim().isEmpty) return null;
  return _normPath(v.trim());
}

bool _pubCacheAnchored(String path) {
  final p = _normPath(path);
  final env = _envPath('PUB_CACHE');
  if (env != null) return p == env || p == '$env/.pub-cache';
  final home = _envPath('HOME') ?? _envPath('USERPROFILE');
  return home != null && p == '$home/.pub-cache';
}

bool _toolCacheAnchored(String p, String root) {
  // flutter/<single version-shaped segment>/flutter
  // — no any-depth/any-name middle (round 18).
  final prefix = '$root/flutter/';
  if (!p.startsWith(prefix) ||
      !p.endsWith('/flutter') ||
      p.length <= prefix.length + '/flutter'.length) {
    return false;
  }
  final middle = p.substring(prefix.length, p.length - '/flutter'.length);
  return !middle.contains('/') &&
      RegExp(
        r'^[0-9A-Za-z._+-]*\d+\.\d+\.\d+'
        r'[0-9A-Za-z._+-]*$',
      ).hasMatch(middle);
}

bool _flutterRootAnchored(String path) => _flutterRootAnchoredIn(
  path,
  envRoot: _envPath('FLUTTER_ROOT'),
  home: _envPath('HOME') ?? _envPath('USERPROFILE'),
  toolCache: _envPath('RUNNER_TOOL_CACHE'),
);

/// Pure core of [_flutterRootAnchored] with the
/// environment explicit — the round-18 behavior
/// matrix judges every leg through this, because
/// the flutter tool itself sets FLUTTER_ROOT
/// inside the test process and an env-exact
/// early return would leave the HOME / repo /
/// toolcache legs unexercised.
bool _flutterRootAnchoredIn(
  String path, {
  String? envRoot,
  String? home,
  String? toolCache,
}) {
  final p = _normPath(path);
  final cwd = _normPath(Directory.current.path);
  // A planted toolchain inside the app tree
  // itself never anchors (round 18).
  if (p == cwd || p.startsWith('$cwd/')) return false;
  if (envRoot != null) return p == envRoot;
  // The repo-relative toolchain:
  // ../../toolchain/flutter from the app cwd.
  final cwdParts = cwd.split('/');
  if (cwdParts.length > 2) {
    final repoToolchain =
        '${cwdParts.sublist(0, cwdParts.length - 2).join('/')}'
        '/toolchain/flutter';
    if (p == repoToolchain) return true;
  }
  if (home != null &&
      (p == '$home/flutter' || p == '$home/toolchain/flutter')) {
    return true;
  }
  if (toolCache != null && _toolCacheAnchored(p, toolCache)) {
    return true;
  }
  return _toolCacheAnchored(p, '/opt/hostedtoolcache');
}

/// Build 2191 (R2191-3 round 19): the VALUES in
/// android/local.properties. Round 14 pinned the
/// key set only and dropped every value unread,
/// while the hash-pinned settings gradle reads
/// flutter.sdk and includeBuilds that SDK's
/// flutter_tools gradle — so redirecting
/// flutter.sdk to a planted in-app-tree toolchain
/// (the place round 18 banned in package_config)
/// passed every pin. The three path values are
/// now judged as places, compared in memory and
/// never printed (no value in any assertion
/// actual, reason, or failure message):
/// flutter.sdk through the existing
/// [_flutterRootAnchored] place check; sdk.dir /
/// cmake.dir against the exact HOME / repo-
/// toolchain / CI shapes recorded below. A path
/// inside the app tree never anchors for any of
/// the three, env-exact included, and a relative
/// path never anchors (a relative redirect
/// resolves against the android project dir).
/// Absent file (CI before the Flutter tool
/// writes it) and absent sdk.dir / cmake.dir
/// keys are handled: no value in the file, no
/// redirect in the file — settings gradle
/// refuses without flutter.sdk and AGP falls
/// back to the operator/CI environment without
/// sdk.dir. Env values are compared, never
/// printed; env trust itself (FLUTTER_ROOT /
/// ANDROID_HOME / ANDROID_SDK_ROOT / CMAKE_HOME
/// / HOME operator- or CI-set) stays the named
/// residual of rounds 17-18. Regeneration
/// order (measured round 19): a plain
/// `flutter test` rewrites local.properties
/// with the tool's own SDK places before the
/// census reads it, neutralizing a planted
/// redirect for flutter-tool builds; the pin
/// judges the file as found in the lanes that
/// read it unregenerated (direct gradle,
/// `flutter test --no-pub`, census before
/// regeneration) — the rounds 15-18
/// generated-file caveat, now measured.
String? _repoToolchainDir() {
  // ../../toolchain from the app cwd — the
  // sibling toolchain the repo-relative
  // flutterRoot leg anchors to.
  final parts = _normPath(Directory.current.path).split('/');
  if (parts.length <= 2) return null;
  return '${parts.sublist(0, parts.length - 2).join('/')}'
      '/toolchain';
}

bool _inAppTree(String p) {
  final cwd = _normPath(Directory.current.path);
  return p == cwd || p.startsWith('$cwd/');
}

bool _absolutePath(String p) =>
    p.startsWith('/') || RegExp(r'^[A-Za-z]:/').hasMatch(p);

/// The exact Android SDK places sdk.dir may
/// name: env-exact ANDROID_HOME /
/// ANDROID_SDK_ROOT, the repo toolchain
/// (today's local shape), exact HOME shapes
/// (Android Studio Linux/macOS/Windows defaults
/// and toolchain checkouts), and the CI runner
/// shapes (GitHub-hosted Linux/macOS/Windows).
/// Recorded shapes, not suffixes: any other
/// place — a planted in-tree SDK included —
/// is unanchored.
bool _sdkDirAnchored(String path) => _sdkDirAnchoredIn(
  path,
  envRoots: [_envPath('ANDROID_HOME'), _envPath('ANDROID_SDK_ROOT')],
  home: _envPath('HOME') ?? _envPath('USERPROFILE'),
);

bool _sdkDirAnchoredIn(
  String path, {
  List<String?> envRoots = const [],
  String? home,
}) {
  final p = _normPath(path);
  if (!_absolutePath(p) || _inAppTree(p)) return false;
  if (envRoots.contains(p)) return true;
  final toolchain = _repoToolchainDir();
  if (toolchain != null &&
      (p == '$toolchain/android-sdk' || p == '$toolchain/android/sdk')) {
    return true;
  }
  if (home != null &&
      (p == '$home/Android/Sdk' ||
          p == '$home/Library/Android/sdk' ||
          p == '$home/AppData/Local/Android/Sdk' ||
          p == '$home/android-sdk' ||
          p == '$home/toolchain/android-sdk' ||
          p == '$home/toolchain/android/sdk')) {
    return true;
  }
  return p == '/usr/local/lib/android/sdk' ||
      p == '/usr/lib/android-sdk' ||
      p == '/opt/android-sdk' ||
      p == '/opt/android/sdk' ||
      p == 'C:/Android/android-sdk' ||
      p == 'C:/Program Files (x86)/Android/android-sdk';
}

bool _cmakeVersionSegment(String s) =>
    RegExp(r'^[0-9A-Za-z._+-]*\d+\.\d+(\.\d+)?[0-9A-Za-z._+-]*$').hasMatch(s);

/// cmake.dir under an anchored Android SDK:
/// `sdk/cmake/<single version-shaped segment>`
/// — the AGP-bundled cmake shape.
bool _sdkCmakeAnchored(String p, String sdk) {
  final prefix = '$sdk/cmake/';
  if (!p.startsWith(prefix)) return false;
  final rest = p.substring(prefix.length);
  return !rest.contains('/') && _cmakeVersionSegment(rest);
}

/// The exact cmake places cmake.dir may name:
/// env-exact CMAKE_HOME, the system prefixes
/// (today's local shape is the /usr prefix),
/// the repo toolchain, cmake under an anchored
/// Android SDK shape above, exact HOME
/// toolchain shapes, and CI toolcache cmake
/// with a single version-shaped segment.
/// Recorded shapes, not suffixes: any other
/// place — a planted in-tree cmake included —
/// is unanchored.
bool _cmakeDirAnchored(String path) => _cmakeDirAnchoredIn(
  path,
  envRoot: _envPath('CMAKE_HOME'),
  home: _envPath('HOME') ?? _envPath('USERPROFILE'),
  toolCache: _envPath('RUNNER_TOOL_CACHE'),
);

bool _cmakeDirAnchoredIn(
  String path, {
  String? envRoot,
  String? home,
  String? toolCache,
}) {
  final p = _normPath(path);
  if (!_absolutePath(p) || _inAppTree(p)) return false;
  if (envRoot != null && p == envRoot) return true;
  if (p == '/usr' ||
      p == '/usr/local' ||
      p == '/opt/homebrew' ||
      p == '/Applications/CMake.app/Contents' ||
      p == 'C:/Program Files/CMake') {
    return true;
  }
  final toolchain = _repoToolchainDir();
  if (toolchain != null &&
      (p == '$toolchain/cmake' ||
          _sdkCmakeAnchored(p, '$toolchain/android-sdk') ||
          _sdkCmakeAnchored(p, '$toolchain/android/sdk'))) {
    return true;
  }
  if (home != null &&
      (p == '$home/toolchain/cmake' ||
          _sdkCmakeAnchored(p, '$home/Android/Sdk') ||
          _sdkCmakeAnchored(p, '$home/Library/Android/sdk') ||
          _sdkCmakeAnchored(p, '$home/AppData/Local/Android/Sdk') ||
          _sdkCmakeAnchored(p, '$home/android-sdk') ||
          _sdkCmakeAnchored(p, '$home/toolchain/android-sdk') ||
          _sdkCmakeAnchored(p, '$home/toolchain/android/sdk'))) {
    return true;
  }
  for (final sdk in const [
    '/usr/local/lib/android/sdk',
    '/usr/lib/android-sdk',
    '/opt/android-sdk',
    '/opt/android/sdk',
    'C:/Android/android-sdk',
    'C:/Program Files (x86)/Android/android-sdk',
  ]) {
    if (_sdkCmakeAnchored(p, sdk)) return true;
  }
  for (final root in [toolCache, '/opt/hostedtoolcache']) {
    if (root == null) continue;
    final prefix = '$root/cmake/';
    if (!p.startsWith(prefix)) continue;
    var rest = p.substring(prefix.length);
    if (rest.endsWith('/x64')) {
      rest = rest.substring(0, rest.length - '/x64'.length);
    }
    if (!rest.contains('/') && _cmakeVersionSegment(rest)) {
      return true;
    }
  }
  return false;
}

/// Decode one key/value the way
/// java.util.Properties.load does (the settings
/// gradle reader): \t \n \r \f, \uXXXX (extra
/// u's allowed), and any other escaped char is
/// itself — so an escaped spelling of a planted
/// path decodes to the planted path and is
/// judged as such, never as its spelling. A
/// malformed \u escape throws in Java and
/// throws here (fixed message, no content):
/// the gradle build would refuse the file.
String _propertiesUnescape(String s) {
  final out = StringBuffer();
  var i = 0;
  while (i < s.length) {
    final c = s[i];
    if (c != '\\') {
      out.write(c);
      i++;
      continue;
    }
    i++;
    if (i >= s.length) {
      out.write('\\');
      break;
    }
    final e = s[i];
    i++;
    switch (e) {
      case 't':
        out.write('\t');
      case 'n':
        out.write('\n');
      case 'r':
        out.write('\r');
      case 'f':
        out.write('\f');
      case 'u':
        while (i < s.length && s[i] == 'u') {
          i++;
        }
        if (i + 4 > s.length ||
            !RegExp(r'^[0-9a-fA-F]{4}$').hasMatch(s.substring(i, i + 4))) {
          throw const FormatException('malformed unicode escape');
        }
        out.writeCharCode(int.parse(s.substring(i, i + 4), radix: 16));
        i += 4;
      default:
        out.write(e);
    }
  }
  return out.toString();
}

/// Parse local.properties content the way
/// java.util.Properties.load does: comment /
/// blank lines, backslash line continuation,
/// key terminated by an unescaped = / : /
/// whitespace, one optional separator, value
/// the rest of the logical line. Returns the
/// decoded keys in file order and ONLY the
/// three path values (flutter.sdk / sdk.dir /
/// cmake.dir, last-wins as in Java); every
/// other value is dropped unjudged and nothing
/// returned is ever printed. [content] is the
/// file bytes read as latin1, mirroring
/// Properties.load(InputStream)'s ISO-8859-1 —
/// non-ASCII places arrive as \u escapes and
/// decode above.
({List<String> keys, Map<String, String> pathValues}) _parseLocalProperties(
  String content,
) {
  const pathKeys = {'flutter.sdk', 'sdk.dir', 'cmake.dir'};
  final keys = <String>[];
  final pathValues = <String, String>{};
  final lines = content.split(RegExp(r'\r\n|\r|\n'));
  var i = 0;
  bool isWs(String c) => c == ' ' || c == '\t' || c == '\f';
  while (i < lines.length) {
    var line = lines[i];
    i++;
    final trimmed = line.trimLeft();
    if (trimmed.isEmpty || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      continue;
    }
    // Continuation: an odd run of trailing
    // backslashes joins the next line, its
    // leading whitespace stripped.
    while (true) {
      var trailing = 0;
      while (trailing < line.length &&
          line[line.length - 1 - trailing] == '\\') {
        trailing++;
      }
      if (trailing.isEven || i >= lines.length) break;
      line =
          line.substring(0, line.length - 1) +
          lines[i].replaceFirst(RegExp(r'^[ \t\f]+'), '');
      i++;
    }
    var at = 0;
    while (at < line.length && isWs(line[at])) {
      at++;
    }
    final keyStart = at;
    while (at < line.length) {
      final c = line[at];
      if (c == '\\') {
        at += 2;
        if (at > line.length) at = line.length;
        continue;
      }
      if (c == '=' || c == ':' || isWs(c)) break;
      at++;
    }
    final key = _propertiesUnescape(line.substring(keyStart, at));
    keys.add(key);
    while (at < line.length && isWs(line[at])) {
      at++;
    }
    if (at < line.length && (line[at] == '=' || line[at] == ':')) {
      at++;
      while (at < line.length && isWs(line[at])) {
        at++;
      }
    }
    if (pathKeys.contains(key)) {
      pathValues[key] = _propertiesUnescape(line.substring(at));
    }
  }
  return (keys: keys, pathValues: pathValues);
}

int _treeRegexCount(Map<String, String> tree, String pattern) => tree.values
    .fold(0, (sum, src) => sum + RegExp(pattern).allMatches(src).length);

/// Build 2191 (R2191-3 round 6): the AndroidManifest.xml
/// inside an in-tree AAR (a zip), read through its
/// central directory — the merged-manifest census pins
/// what exists in the tree, so an AAR swapped for one
/// declaring components breaks it.
String _aarManifest(String path) {
  final bytes = File(path).readAsBytesSync();
  int u16(int at) => bytes[at] | (bytes[at + 1] << 8);
  int u32(int at) =>
      bytes[at] |
      (bytes[at + 1] << 8) |
      (bytes[at + 2] << 16) |
      (bytes[at + 3] << 24);
  // End of central directory: last PK\x05\x06.
  var eocd = -1;
  for (var i = bytes.length - 22; i >= 0; i--) {
    if (bytes[i] == 0x50 &&
        bytes[i + 1] == 0x4b &&
        bytes[i + 2] == 0x05 &&
        bytes[i + 3] == 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw StateError('no zip directory in $path');
  var at = u32(eocd + 16);
  while (at + 46 <= bytes.length &&
      bytes[at] == 0x50 &&
      bytes[at + 1] == 0x4b &&
      bytes[at + 2] == 0x01 &&
      bytes[at + 3] == 0x02) {
    final method = u16(at + 10);
    final compSize = u32(at + 20);
    final nameLen = u16(at + 28);
    final extraLen = u16(at + 30);
    final commentLen = u16(at + 32);
    final localAt = u32(at + 42);
    final name = String.fromCharCodes(
      bytes.sublist(at + 46, at + 46 + nameLen),
    );
    if (name == 'AndroidManifest.xml') {
      final dataAt = localAt + 30 + u16(localAt + 26) + u16(localAt + 28);
      final comp = bytes.sublist(dataAt, dataAt + compSize);
      final raw = method == 8 ? ZLibDecoder(raw: true).convert(comp) : comp;
      return String.fromCharCodes(raw);
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  throw StateError('no AndroidManifest.xml in $path');
}

List<String> _treeRegexFiles(Map<String, String> tree, String pattern) => [
  for (final e in tree.entries)
    if (RegExp(pattern).hasMatch(e.value)) e.key,
]..sort();

void main() {
  final controller = _src(_controllerPath);
  final flat = _flat(controller);
  final shell = _src(_shellPath);
  final shellFlat = _flat(shell);

  group('2191 SA-1 — run-owned marker heartbeat', () {
    test('armed at run start with no session-state '
        'precondition (disconnected sweep included)', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // Head-anchored chain: the flag, then the timer,
      // before any await of the run — gating the arm
      // on a live session (the 2190 poll shape) breaks
      // this chain, not just a count.
      // PIN UPDATED by build 2192: the run-start
      // progress resets (candidate/phase/held) sit
      // between the flag and the arm; the arm is
      // still synchronous, unconditional and before
      // any await.
      expect(
        run,
        contains(
          '_dpiLabRunning = true; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          '_labMarkerHeartbeat?.cancel(); '
          '_labMarkerHeartbeat = Timer.periodic('
          'const Duration(seconds: 60), (_) { '
          'if (!_dpiLabRunning) return; '
          'unawaited(AndroidCore.setDpiLabRunning(true, heartbeat: true)); '
          '});',
        ),
      );
      // The disconnected-start precondition itself:
      // nothing before the arm reads a session's
      // running state, and the arm precedes the
      // marker set and the first run-start sample.
      final armAt = run.indexOf('_labMarkerHeartbeat = Timer.periodic(');
      expect(armAt, greaterThanOrEqualTo(0));
      expect(run.substring(0, armAt), isNot(contains('.running')));
      expect(run.substring(0, armAt), isNot(contains('state.running')));
      _before(
        run,
        '_labMarkerHeartbeat = Timer.periodic(',
        'await AndroidCore.setDpiLabRunning(true);',
      );
      _before(
        run,
        'await AndroidCore.setDpiLabRunning(true);',
        'final firstReadRead = await _labBoundedRead(',
      );
      expect(_count(run, 'Timer.periodic('), 1);
    });

    test('the poll no longer carries the heartbeat', () {
      final poll = _region(
        controller,
        'Future<void> _pollTick()',
        'Future<void> _adaptiveTick(',
      );
      expect(poll, isNot(contains('AndroidCore.setDpiLabRunning')));
      expect(poll, isNot(contains('_labMarkerHeartbeat')));
    });

    test('cancelled in the finally on every exit, '
        'before the marker clears', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // PIN UPDATED by build 2192 adversarial:
      // the finally also clears the phase flags
      // (open/active — never stick past the run,
      // whatever threw) and the run progress
      // (candidate/phase/held) after the running
      // flag drops and before the marker clears;
      // the heartbeat cancel still leads.
      // PIN UPDATED 2192 (adversarial r4): before
      // the marker clears the finally also reaps
      // the Lab's desync proxy (a sweep-cancel
      // never opens the real phase), ownership AND
      // not-connecting guarded.
      expect(
        run,
        contains(
          '} finally { _labMarkerHeartbeat?.cancel(); '
          '_labMarkerHeartbeat = null; '
          '_labEngineBaseline.clear(); '
          '_labExternalStatesAtRunStart = const {}; '
          '_dpiLabRunning = false; '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { try { '
          'await ZapretPlatform.stop(); } catch (_) {} } '
          'await AndroidCore.setDpiLabRunning(false); }',
        ),
      );
      // Declaration + re-arm cancel + arm + finally
      // cancel + null — a second arm site or a deleted
      // cancel breaks the exact count.
      expect(_count(flat, '_labMarkerHeartbeat'), 5);
      expect(flat, contains('Timer? _labMarkerHeartbeat;'));
    });
  });

  group('2191 SA-2 + R2191-1 — marker first, '
      'two-read stability', () {
    test('marker first (awaited), external capture, '
        'two reads across a settle, stability '
        're-check, then baseline and sweep', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // R2191-1: no sample before the marker — the
      // pre-marker baseline read is gone, and the
      // marker set is the run's first await (only the
      // synchronous resets sit between the heartbeat
      // arm and it, pinned by the adjacency below).
      expect(run, isNot(contains('beforeMarker')));
      // Round 9: pre-marker COMPARATOR reads sit
      // between try and the marker (states, snapshots,
      // sample — compared post-settle, never the
      // baseline); the marker still precedes every
      // baseline read.
      expect(
        run,
        contains(
          '_labReconnectDeferJournaled = false; '
          'try { final freshDeadline = '
          'DateTime.now().add('
          'const Duration(seconds: 20)); '
          // Round 11: the on/identity comparator
          // pair FIRST, before snapshot/sample/fresh
          // (a proxy-mode tap in that window moved
          // no leg when the pair sat after fresh).
          'final onPreRead = '
          'await _labBoundedRead<bool?>( '
          'labExternalOnState, false, freshDeadline, '
          'isCancelled, ); '
          'final identityPreRead = '
          'await _labBoundedRead<String?>( '
          'labExternalOnIdentity, \'\', freshDeadline, '
          'isCancelled, ); '
          'final engineSnapshotsBeforeRead = '
          'await _labBoundedRead<Map<String, '
          'LabEngineSnapshot>?>( '
          'XrayPlatform.labEngineSnapshots, null, '
          'freshDeadline, isCancelled, ); '
          'final preMarkerRead = await _labBoundedRead( '
          '_labStateSample, XrayState.stopped, '
          'freshDeadline, isCancelled, ); '
          'final preMarker = preMarkerRead.value; '
          // Round 10: the Mozilla comparator is
          // fresh (not the poll cache), with
          // externalActive / on-state / native
          // identity comparators beside it, all
          // pre-marker inside the one deadline.
          'final freshPreRead = await _labBoundedRead( '
          'labFreshExternalStatus, true, freshDeadline, '
          'isCancelled, ); '
          'final freshPre = '
          'freshPreRead.ok && freshPreRead.value; '
          'final externalStatesBefore = '
          'labExternalEngineStates?.call() ?? '
          'const <String, String>{}; '
          'final externalActiveBefore = '
          'labExternalEngineActive?.call() ?? false; '
          'await AndroidCore.setDpiLabRunning(true);',
        ),
      );
      // The whole start sequence chained adjacently:
      // marker, THEN the fresh core-status read, THEN
      // the externalBefore capture, THEN the first
      // read, the settle, the post-settle fresh read,
      // the second read, and the full stability
      // re-check (both fresh reads landed, failed
      // samples, seq/session identity, external
      // engine, cancel latch, owner stop, and every
      // connect-in-flight signal the run-start
      // refusal reads). Moving the capture after
      // atStart (the reviewer's mutation), capturing
      // from the poll cache (dropping the first fresh
      // read), dropping the post-settle fresh read,
      // sampling before the marker, dropping the
      // settle or dropping any leg breaks this chain.
      expect(
        run,
        contains(
          'await AndroidCore.setDpiLabRunning(true); '
          'final freshBeforeRead = await _labBoundedRead( '
          'labFreshExternalStatus, true, freshDeadline, '
          'isCancelled, ); '
          'final freshBefore = '
          'freshBeforeRead.ok && freshBeforeRead.value; '
          'final onBeforeRead = '
          'await _labBoundedRead<bool?>( '
          'labExternalOnState, false, freshDeadline, '
          'isCancelled, ); '
          'final externalBefore = '
          'labExternalEngineActive?.call() ?? false; '
          'final firstReadRead = await _labBoundedRead( '
          '_labStateSample, XrayState.stopped, '
          'freshDeadline, isCancelled, ); '
          'final firstRead = firstReadRead.value; '
          'await Future<void>.delayed('
          'const Duration(milliseconds: 500)); '
          'final freshAfterRead = await _labBoundedRead( '
          'labFreshExternalStatus, true, freshDeadline, '
          'isCancelled, ); '
          'final freshAfter = '
          'freshAfterRead.ok && freshAfterRead.value; '
          'final onAfterRead = '
          'await _labBoundedRead<bool?>( '
          'labExternalOnState, false, freshDeadline, '
          'isCancelled, ); '
          'final identityAfterRead = '
          'await _labBoundedRead<String?>( '
          'labExternalOnIdentity, \'\', freshDeadline, '
          'isCancelled, ); '
          'final atStartRead = await _labBoundedRead( '
          '_labStateSample, XrayState.stopped, '
          'freshDeadline, isCancelled, ); '
          'final atStart = atStartRead.value; '
          'final engineSnapshotsRead = '
          'await _labBoundedRead<Map<String, '
          'LabEngineSnapshot>?>( '
          'XrayPlatform.labEngineSnapshots, null, '
          'freshDeadline, isCancelled, ); '
          'final engineSnapshots = '
          'engineSnapshotsRead.value; '
          'final engineSnapshotsBefore = '
          'engineSnapshotsBeforeRead.value; '
          'final externalStatesAfter = '
          'labExternalEngineStates?.call() ?? '
          'const <String, String>{}; '
          'final engineSnapshotUnproven = '
          '!engineSnapshotsBeforeRead.ok || '
          'engineSnapshotsBefore == null || '
          '!engineSnapshotsRead.ok || '
          'engineSnapshots == null || '
          '_labSnapshotsChanged(engineSnapshotsBefore, '
          'engineSnapshots) || '
          'engineSnapshots.entries.any( (e) => '
          'e.value.present && '
          '(!e.value.processAlive || '
          '_labSnapshotStale(e.key, e.value)), ); '
          'if (!freshPre || !freshBefore || '
          '!freshAfter || '
          '!onPreRead.ok || !onBeforeRead.ok || '
          '!onAfterRead.ok || '
          'onPreRead.value == null || '
          'onBeforeRead.value == null || '
          'onAfterRead.value == null || '
          'onPreRead.value != onAfterRead.value || '
          'onBeforeRead.value != onAfterRead.value || '
          '!identityPreRead.ok || '
          '!identityAfterRead.ok || '
          'identityPreRead.value == null || '
          'identityAfterRead.value == null || '
          'identityPreRead.value != '
          'identityAfterRead.value || '
          'externalActiveBefore != externalBefore || '
          'atStart.vpnTransportIdentity == '
          '\'unreadable\' || '
          '!preMarkerRead.ok || !firstReadRead.ok || '
          '!atStartRead.ok || '
          'engineSnapshotUnproven || '
          '_labSampleFailed(preMarker) || '
          '_labSampleFailed(firstRead) || '
          '_labSampleFailed(atStart) || '
          '_labRunStartChanged(preMarker, atStart) || '
          '_labRunStartChanged(firstRead, atStart) || '
          '_labExternalStatesChanged( '
          'externalStatesBefore, externalStatesAfter, '
          ') || '
          '(labExternalEngineActive?.call() ?? false) '
          '!= externalBefore || '
          '_dpiLabCancelRequested || '
          '(isCancelled?.call() ?? false) || '
          'connecting || _switchBusy || '
          '_reconnectAttemptInFlight || '
          '(labExternalConnectInFlight?.call() ?? false)) {',
        ),
      );
      // Exact censuses: one awaited marker set (plus
      // the heartbeat's unawaited refresh), one
      // externalBefore capture + one compare, and
      // firstRead read only by its capture and the
      // two stability legs.
      expect(_count(run, 'await AndroidCore.setDpiLabRunning(true);'), 1);
      expect(
        _count(run, 'AndroidCore.setDpiLabRunning(true, heartbeat: true)'),
        1,
      );
      // Round 9: + the foreign-baseline computation.
      // Round 10: + the pre-marker comparator
      // compare (externalActiveBefore != ...).
      expect(_count(run, 'externalBefore'), 5);
      // Round 2: exactly the two fresh reads in the
      // run (before capture, after settle), each
      // judged once in the abort condition. Round 3:
      // the native on-state beside each, and every
      // read bounded by the one deadline (fresh x2,
      // on-state x2, sample x2 = six bounded reads).
      // Round 10: + the pre-marker fresh/on/identity
      // comparators and the post-settle identity
      // read (fresh x3, on-state x3, identity x2,
      // thirteen bounded reads, one deadline).
      expect(_count(run, 'labFreshExternalStatus'), 3);
      expect(_count(run, 'labExternalOnState'), 3);
      expect(_count(run, 'labExternalOnIdentity'), 4);
      expect(_count(run, 'freshPre'), 5);
      expect(_count(run, 'freshBefore'), 5);
      expect(_count(run, 'freshAfter'), 5);
      expect(_count(run, 'onPreRead'), 4);
      expect(_count(run, 'onBeforeRead'), 4);
      // Round 13: + mozillaBorrowedAtStart's read.
      expect(_count(run, 'onAfterRead'), 8);
      expect(_count(run, 'identityPreRead'), 4);
      expect(_count(run, 'identityAfterRead'), 5);
      expect(_count(run, 'final externalActiveBefore ='), 1);
      expect(_count(run, 'externalActiveBefore != externalBefore'), 1);
      expect(_count(run, 'firstRead'), 6);
      expect(_count(run, '_labBoundedRead'), 13);
      expect(_count(run, 'freshDeadline'), 14);
      // Abort honestly: journal, empty return, and
      // only then the baseline assignment and sweep.
      expect(
        run,
        contains(
          "'run was starting. Run the Lab again.', "
          'ok: false, ); } return const []; } '
          '_labXrayStopSeqAtRunStart = '
          'atStart.xrayUserStopSeq; '
          '_labOtherStopSeqAtRunStart = '
          'atStart.labUserStopSeq; '
          '_labAwgStopSeqAtRunStart = '
          'atStart.awgUserStopSeq; '
          '_labBridgeRunningAtRunStart = '
          'atStart.bridgeRunning; '
          '_labExternalActiveAtRunStart = '
          'externalBefore; '
          '_labExternalOnAtRunStart = '
          'onAfterRead.value ?? false; '
          '_labVpnTransportAtRunStart = '
          'atStart.vpnTransportUp; '
          '_labRunningAtRunStart = atStart.running; '
          '_labPausedAtRunStart = atStart.paused; '
          '_labSinceMsAtRunStart = atStart.sinceMs; '
          '_labForeignTransportAtRunStart = '
          '_labForeignTransport(atStart, '
          'onAfterRead.value, externalBefore) && '
          '!engineSnapshots.values.any('
          '(s) => s.present); '
          '_labExternalStatesAtRunStart = '
          'externalStatesBefore; '
          '_labTransportIdentityAtRunStart = '
          'atStart.vpnTransportIdentity; '
          '_labExternalOnIdentityAtRunStart = '
          'identityAfterRead.value ?? \'\'; '
          '_labKillSwitchHeldAtRunStart = '
          'atStart.killSwitchHeld; '
          '_labEngineBaseline ..clear() '
          '..addEntries(engineSnapshots.entries'
          '.where((e) => e.value.present)); '
          // Round 12/13/14/15/16: the borrowed-
          // baseline journal caveats sit adjacently
          // between the baseline and the sweep
          // (whole calls pinned in the round-12-16
          // groups; round 15 dropped the WARP/
          // MASQUE tunRunning suppression leg,
          // round 16 the bridgeRunning claim leg,
          // round 17 the running/killSwitchHeld
          // async-teardown statics — no suppression
          // leg remains).
          "final mozillaStateAtStart = "
          "externalStatesBefore['mozilla']; "
          'final mozillaBorrowedAtStart = '
          '(onAfterRead.value ?? false) || '
          '(mozillaStateAtStart != null && '
          "!mozillaStateAtStart.startsWith('off/') && "
          "mozillaStateAtStart != 'unknown'); "
          'if (atStart.vpnTransportUp || '
          'atStart.vpnTransportIdentity == '
          '\'unreadable\') { '
          "diagnostics.add( 'dpilab', "
          "'DPI Lab note: a VPN transport is part of ' "
          "'the borrowed baseline for this run; if ' "
          "'it is another app\\'s VPN, an ' "
          "'egress switch behind the same tunnel ' "
          "'cannot be seen, so verdicts may span it.', "
          'ok: false, ); } '
          'if (mozillaBorrowedAtStart) { '
          "diagnostics.add( 'dpilab', "
          "'DPI Lab note: Mozilla is part of the ' "
          "'borrowed baseline for this run; a pooled ' "
          "'upstream affinity move, slot emptying, ' "
          "'fallback serve or replenishment moves a ' "
          "'generation and cancels the run; if the ' "
          "'transport is h1, it dials fresh for ' "
          "'every tunnel, so its egress may churn ' "
          "'per tunnel unseen.', "
          'ok: false, ); } '
          'return await _runDpiLabGuarded(',
        ),
      );
      _before(
        run,
        '_labRunStartChanged(firstRead, atStart)',
        'return await _runDpiLabGuarded(',
      );
    });

    test('the identity compare covers every seq and '
        'session field, and only those', () {
      expect(
        flat,
        contains(
          'bool _labRunStartChanged(XrayState before, '
          'XrayState after) => '
          'before.xrayUserStopSeq != '
          'after.xrayUserStopSeq || '
          'before.labUserStopSeq != '
          'after.labUserStopSeq || '
          'before.awgUserStopSeq != '
          'after.awgUserStopSeq || '
          'before.running != after.running || '
          'before.sinceMs != after.sinceMs || '
          'before.paused != after.paused || '
          'before.killSwitchHeld != '
          'after.killSwitchHeld || '
          'before.userStopped != after.userStopped || '
          'before.bridgeRunning != after.bridgeRunning || '
          'before.vpnTransportUp != after.vpnTransportUp || '
          'before.vpnTransportIdentity != '
          'after.vpnTransportIdentity;',
        ),
      );
      // Definition + the two run-start call sites
      // (round 9: pre-marker comparator + settle).
      expect(_count(flat, '_labRunStartChanged('), 3);
    });
  });

  group('2191 SA-3 — execution-side stand-down', () {
    test('the origin discriminator re-checks inside '
        '_disconnectMode, before any stop', () {
      final disconnectMode = _region(
        shell,
        'Future<bool> _disconnectMode(',
        'Future<void> _connectWithChain(',
      );
      expect(
        disconnectMode,
        contains(
          'Future<bool> _disconnectMode( int m, '
          '{ bool automatic = false, '
          'bool labStandDown = false, }) async { '
          'if (automatic && labStandDown && '
          '_xray.dpiLabRunActive) {',
        ),
      );
      // Stand down = journal + return false, chained
      // ahead of the user-cancel hook and the switch:
      // no stop, no cancel.
      expect(
        disconnectMode,
        contains(
          "'down at execution: a DPI Lab run is active.', "
          '); return false; } if (automatic) {',
        ),
      );
      _before(
        disconnectMode,
        'if (automatic && labStandDown && '
            '_xray.dpiLabRunActive) {',
        'switch (m) {',
      );
      _before(
        disconnectMode,
        'return false;',
        'await _xray.cancelDpiLabRunForUserAction('
            'stopOrigin: true);',
      );
      expect(disconnectMode, contains('return true; }'));
    });

    test('only the two enqueue-gated timers carry '
        'the origin; own-attempt cleanups do not', () {
      // Exact origin census: budget tick + screen-off
      // are the ONLY labStandDown callers.
      expect(_count(shellFlat, 'labStandDown: true'), 2);
      expect(_count(shellFlat, 'labStandDown'), 4);
      final budget = _region(
        shell,
        'void _budgetTick()',
        'void _offerAlternative(',
      );
      expect(
        budget,
        contains(
          'if (!await _disconnectMode( mode, '
          'automatic: true, labStandDown: true, )) { '
          '_budgetDisconnecting = false; }',
        ),
      );
      final screenOff = _region(
        shell,
        '_screenOffSub = NetworkInfoService.screenOffRequests',
        '_ovpnFileSub =',
      );
      expect(
        screenOff,
        contains(
          '_disconnectMode(running, automatic: true, '
          'labStandDown: true)',
        ),
      );
      // The landed-attempt cleanup must still stop its
      // own attempt: automatic WITHOUT the origin.
      final tryMode = _region(
        shell,
        'Future<bool> _tryConnectMode(',
        'Future<bool> _disconnectMode(',
      );
      expect(
        tryMode,
        contains(
          'if (automatic) { '
          'await _disconnectMode(m, automatic: true); '
          'return false; }',
        ),
      );
      expect(tryMode, isNot(contains('labStandDown')));
      // The other own-attempt automatic cleanups keep
      // their exact 2190 census (chain landing /
      // attempt / budget-expiry / emergency x2 = m x5,
      // warp-backup 0 and 6), and the user callers are
      // untouched.
      expect(_count(shellFlat, '_disconnectMode(m, automatic: true)'), 5);
      expect(_count(shellFlat, '_disconnectMode(0, automatic: true)'), 1);
      expect(_count(shellFlat, '_disconnectMode(6, automatic: true)'), 1);
      expect(_count(shellFlat, '_disconnectMode(running)'), 2);
      expect(_count(shellFlat, '_disconnectMode(m)'), 1);
      expect(_count(shellFlat, '_disconnectMode('), 13);
    });
  });

  group('2191 R2191-1 round 2 — native start '
      're-check + fresh status', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('CoreService re-checks the marker at '
        'service-start execution, before the claim', () {
      final coreSvc = kt('CoreService.kt');
      // The whole stand-down chained: non-RECONNECT,
      // no Dart origin, marker fresh -> foreground
      // (deadline), breadcrumb, open app, undo the
      // start, not sticky. Dropping the marker check
      // (or the origin leg, which would eat the
      // Dart-cancelled-run connect) breaks it.
      // Round 3: the stand-down discriminates by the
      // marker-set on-since snapshot — pre-marker
      // session adopted (fall through) or duplicate
      // stood down sticky without undo; only a
      // post-marker/off/restart start is undone.
      // Round 4: the adopted fall-through advances
      // the Lab user-stop sequence (a user connect
      // landing cancels the run honestly; delivery
      // before the baseline reads is absorbed in the
      // baseline snapshot) — chained inside the
      // adopted leg only, so advancing in the
      // duplicate leg (stable borrowed session) or
      // dropping the advance breaks this.
      expect(
        coreSvc,
        contains(
          'if (intent?.action != ACTION_RECONNECT && '
          'intent?.getBooleanExtra(EXTRA_DART_START, '
          'false) != true && '
          'ConnectWidget.dpiLabRunning(this) ) { '
          'val preMarkerOnSince = '
          'ConnectWidget.labMarkerOnSinceAtSet '
          'if (on && preMarkerOnSince != 0L && '
          'onSinceMs == preMarkerOnSince ) { '
          'if (serviceAdoptedOnSinceMs == onSinceMs) { '
          'startInForeground() CrashLog.breadcrumb( '
          'this, '
          '"mozilla:service-start-lab-duplicate", ) '
          'return START_STICKY } '
          'CrashLog.breadcrumb( this, '
          '"mozilla:service-start-lab-adopted", ) '
          'if (!ConnectWidget.'
          'noteLabUserConnectLanding(this)) { '
          'startInForeground() CrashLog.breadcrumb( '
          'this, '
          '"mozilla:service-start-lab-adopted-unproven", '
          ') ConnectWidget.openApp(this) turnOff(this) '
          'return START_NOT_STICKY } '
          '} else { startInForeground() '
          'CrashLog.breadcrumb( this, '
          '"mozilla:service-start-lab-stand-down", ) '
          'ConnectWidget.openApp(this) turnOff(this) '
          'return START_NOT_STICKY } }',
        ),
      );
      // The undo exists exactly once in the guarded
      // start, inside the else — an unconditional
      // turnOff back in the stand-down (the mirror
      // kill) breaks the chain above and this census.
      expect(_count(coreSvc, '"mozilla:service-start-lab-stand-down"'), 1);
      expect(_count(coreSvc, '"mozilla:service-start-lab-adopted"'), 1);
      expect(_count(coreSvc, '"mozilla:service-start-lab-duplicate"'), 1);
      expect(
        _count(coreSvc, '"mozilla:service-start-lab-adopted-unproven"'),
        1,
      );
      // Before the claim: a stood-down start never
      // displaces a borrowed session, and the
      // adopted landing's sequence advance precedes
      // the claim that can displace a second
      // borrowed session. After the
      // notification-Stop gate (all three marker
      // gates in this service — Stop, start,
      // automatic reconnect — exact census).
      _before(
        coreSvc,
        '"mozilla:service-start-lab-stand-down"',
        'EngineClaim.claim(this, EngineClaim.MOZILLA)',
      );
      _before(
        coreSvc,
        'ConnectWidget.noteLabUserConnectLanding(this)',
        'EngineClaim.claim(this, EngineClaim.MOZILLA)',
      );
      _before(
        coreSvc,
        'if (intent?.action == ACTION_STOP) {',
        '"mozilla:service-start-lab-stand-down"',
      );
      expect(_count(coreSvc, 'ConnectWidget.dpiLabRunning(this)'), 3);
      expect(_count(coreSvc, 'noteLabUserConnectLanding'), 1);
      // Origin extra: declaration + read + stamp.
      expect(_count(coreSvc, 'EXTRA_DART_START'), 3);
    });

    test('turnOn re-checks at execution; the one '
        'Dart caller is origin-stamped', () {
      final coreSvc = kt('CoreService.kt');
      expect(
        coreSvc,
        contains(
          'fun turnOn(context: Context, '
          'dartInitiated: Boolean = false) { '
          'if (!dartInitiated && '
          'ConnectWidget.dpiLabRunning(context) ) { '
          'CrashLog.breadcrumb( context, '
          '"mozilla:turn-on-lab-stand-down", ) '
          'ConnectWidget.openApp(context) return }',
        ),
      );
      expect(_count(coreSvc, 'ConnectWidget.dpiLabRunning(context)'), 1);
      // The origin rides the service intent for the
      // execution-side re-check there.
      expect(
        coreSvc,
        contains(
          'val intent = Intent(context, '
          'CoreService::class.java) '
          '.putExtra(EXTRA_DART_START, dartInitiated)',
        ),
      );
      // Start-entry census, WHOLE NATIVE TREE
      // (R2191-3: the file-scoped census let a new
      // stamped caller in any other .kt file pass;
      // round 4: the substring census let positional
      // `turnOn(context, true)`, alias-imported
      // `turnOn(c, true)` and every .java file pass):
      // turnOn has exactly three callers in the
      // entire native tree (.kt + .java) — widget
      // and QS tile (native, gated above and at
      // their own marker checks) and MainActivity's
      // setOn branch, the ONLY dartInitiated stamp
      // in the tree. The regex token counts catch an
      // alias import (the import itself names
      // turnOn) and a tear-off; the exact call-shape
      // list catches the positional stamp, which
      // keeps every count.
      final ktTree = _nativeTree();
      expect(ktTree.keys.where((p) => p.endsWith('.java')).toList()..sort(), [
        'android/app/src/main/java/ca/psiphon/'
            'Tun2SocksJniLoader.java',
        'android/app/src/main/java/hev/htproxy/'
            'TProxyService.java',
        'android/app/src/main/java/io/flutter/plugins/'
            'GeneratedPluginRegistrant.java',
      ]);
      expect(_treeCount(ktTree, 'CoreService.turnOn('), 3);
      expect(_treeFilesWith(ktTree, 'CoreService.turnOn('), [
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'ConnectWidget.kt',
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'MainActivity.kt',
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'QuickTile.kt',
      ]);
      // Definition + 3 callers; the 5th turnOn token
      // is the "CoreService.turnOn" crash-log string.
      expect(_treeRegexCount(ktTree, r'\bturnOn\s*\('), 4);
      expect(_treeRegexCount(ktTree, r'\bturnOn\b'), 5);
      expect(_treeRegexFiles(ktTree, r'\bturnOn\b'), [
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'ConnectWidget.kt',
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'CoreService.kt',
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'MainActivity.kt',
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'QuickTile.kt',
      ]);
      // Every turnOn argument list in the tree,
      // exact: the definition, the two native
      // one-arg callers, and MainActivity's NAMED
      // stamp. A positional `true` anywhere — the
      // exact R2191-3 hole — changes this list.
      final turnOnShapes = [
        for (final src in ktTree.values)
          for (final m in RegExp(r'\bturnOn\(([^)]*)\)').allMatches(src))
            m.group(1)!.trim(),
      ]..sort();
      expect(turnOnShapes, [
        'context',
        'context: Context, dartInitiated: Boolean = false',
        'this',
        'this, dartInitiated = true,',
      ]);
      expect(_treeCount(ktTree, 'dartInitiated = true'), 1);
      expect(_treeRegexCount(ktTree, r'\bdartInitiated\b'), 4);
      expect(_treeFilesWith(ktTree, 'dartInitiated = true'), [
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'MainActivity.kt',
      ]);
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          'CoreService.turnOn( this, '
          'dartInitiated = true, )',
        ),
      );
      // No other native entry starts CoreService,
      // anywhere in the tree: the only CoreService
      // intents are turnOn's start, reconnect
      // (Dart-only, session-up only), the
      // notification Stop and turnOff's stopService,
      // all inside CoreService.kt. Round 4: the
      // regex also catches the Java spelling
      // (CoreService.class) in a .java file.
      expect(_treeCount(ktTree, 'CoreService::class.java'), 4);
      expect(
        _treeRegexCount(ktTree, r'\bCoreService\s*(?:::|\.)\s*class\b'),
        4,
      );
      expect(_treeFilesWith(ktTree, 'CoreService::class.java'), [
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'CoreService.kt',
      ]);
      expect(_count(coreSvc, 'Intent(context, CoreService::class.java)'), 3);
      expect(_count(coreSvc, 'Intent(this, CoreService::class.java)'), 1);
      // The origin extra cannot be forged from
      // outside: EVERY VpnService in the manifest is
      // not exported and sits behind
      // BIND_VPN_SERVICE (R2191-3 — the CoreService
      // flip passed every round-2 pin; round 4: an
      // exported flip on Xray/Psiphon/Lantern/UR/
      // Bridge/OpenVPN passed the round-3 pin, which
      // read only CoreService's block). Parse every
      // service block; the BIND_VPN_SERVICE set and
      // each block's exported pin are exact.
      final manifest = _src('android/app/src/main/AndroidManifest.xml');
      final svcBlocks = RegExp(
        r'<service\b.*?</service>',
        dotAll: true,
      ).allMatches(manifest).map((m) => m.group(0)!).toList();
      final vpnBlocks = [
        for (final b in svcBlocks)
          if (b.contains(
            'android:permission='
            '"android.permission.BIND_VPN_SERVICE"',
          ))
            b,
      ];
      final vpnNames = [
        for (final b in vpnBlocks)
          RegExp(r'android:name="([^"]+)"').firstMatch(b)!.group(1),
      ]..sort();
      expect(vpnNames, [
        '.BridgeVpnService',
        '.CoreService',
        '.LanternVpnService',
        '.OpenVpnService',
        '.PsiphonVpnService',
        '.UrVpnService',
        '.XrayVpnService',
      ]);
      for (final b in vpnBlocks) {
        expect(b, contains('android:exported="false"'), reason: b);
        expect(b, isNot(contains('android:exported="true"')), reason: b);
      }
    });

    test('other engines: no native start entry '
        'bypasses the marker', () {
      // Xray Resume verified, not assumed: gated at
      // claim validation AND at resumeTunnel
      // execution (exact census of marker reads).
      final xray = kt('XrayVpnService.kt');
      expect(_count(xray, 'ConnectWidget.dpiLabRunning(this)'), 2);
      expect(xray, contains('!ConnectWidget.dpiLabRunning(this)'));
      // Widget/QS start Mozilla only — neither file
      // names another engine's service.
      for (final name in ['ConnectWidget.kt', 'QuickTile.kt']) {
        final src = kt(name);
        for (final svc in [
          'XrayVpnService',
          'PsiphonVpnService',
          'LanternVpnService',
          'OpenVpnService',
          'UrVpnService',
          'BridgeVpnService',
        ]) {
          expect(src, isNot(contains(svc)), reason: '$name/$svc');
        }
      }
      // Every other engine's notification offers
      // Stop only (one addAction each; Xray's
      // pause/resume/rotate and the WG companion's
      // stop/rotate — both rotates land in Dart's
      // _notificationRotate, which needs a running
      // session and switches through the Dart gate —
      // are the pinned exceptions).
      for (final name in [
        'BridgeVpnService.kt',
        'LanternVpnService.kt',
        'OpenVpnService.kt',
        'PsiphonVpnService.kt',
        'UrVpnService.kt',
        'CoreService.kt',
      ]) {
        expect(_count(kt(name), '.addAction('), 1, reason: name);
      }
      expect(_count(kt('WgTunnelEngine.kt'), '.addAction('), 2);
      // Round 4: the named-file counts let a NEW
      // file's notification start action pass.
      // Whole native tree (.kt + .java), exact:
      // addAction sites (6 single-Stop engines +
      // WG x2 + Xray x5 = 13), the Action.Builder
      // sites behind them (Bridge uses the legacy
      // addAction overload, hence 12), and the
      // getService PendingIntents those actions
      // fire (9) — a notification start entry
      // anywhere new breaks a count and the file
      // list.
      final native = _nativeTree();
      const ember = 'android/app/src/main/kotlin/com/ralysnd/ember/';
      expect(_treeRegexCount(native, r'\baddAction\('), 13);
      expect(_treeRegexFiles(native, r'\baddAction\('), [
        '${ember}BridgeVpnService.kt',
        '${ember}CoreService.kt',
        '${ember}LanternVpnService.kt',
        '${ember}OpenVpnService.kt',
        '${ember}PsiphonVpnService.kt',
        '${ember}UrVpnService.kt',
        '${ember}WgTunnelEngine.kt',
        '${ember}XrayVpnService.kt',
      ]);
      expect(_treeRegexCount(native, r'Notification\.Action\.Builder\('), 12);
      expect(_treeRegexCount(native, r'PendingIntent\.getService\('), 9);
      expect(_treeRegexFiles(native, r'PendingIntent\.getService\('), [
        '${ember}BridgeVpnService.kt',
        '${ember}CoreService.kt',
        '${ember}LanternVpnService.kt',
        '${ember}OpenVpnService.kt',
        '${ember}PsiphonVpnService.kt',
        '${ember}UrVpnService.kt',
        '${ember}XrayVpnService.kt',
      ]);
    });

    test('refreshFresh cannot be swallowed and '
        'proves its own read landed', () {
      final core = _flat(_src('lib/core/core_controller.dart'));
      // Whole method chained: wait the in-flight
      // poll out (bounded), then a refresh of its
      // own, judged by the read generation — a
      // swallowed refresh or a failed read returns
      // false and the run start aborts.
      // R2191-4: the deadline bounds the own refresh
      // too, and the call returns when the generation
      // advances instead of awaiting the mirror /
      // accounts tail — awaiting refresh() whole (the
      // ~90 s tail) breaks this chain.
      expect(
        core,
        contains(
          'Future<bool> refreshFresh() async { '
          'if (_disposed) return false; '
          'final deadline = DateTime.now().add('
          'const Duration(seconds: 20)); '
          'while (_polling) { '
          'if (_disposed || '
          'DateTime.now().isAfter(deadline)) '
          'return false; '
          'await Future<void>.delayed('
          'const Duration(milliseconds: 50)); } '
          'if (_disposed) return false; '
          'final gen = _statusReadGen; '
          'var done = false; '
          'unawaited(refresh().whenComplete('
          '() => done = true)); '
          'while (!done && _statusReadGen == gen) { '
          'if (_disposed || '
          'DateTime.now().isAfter(deadline)) { '
          'return _statusReadGen > gen; } '
          'await Future<void>.delayed('
          'const Duration(milliseconds: 50)); } '
          'return _statusReadGen > gen; }',
        ),
      );
      // The generation advances only where a refresh
      // status read lands.
      expect(core, contains('status = next; _statusReadGen++;'));
      expect(_count(core, '_statusReadGen'), 6);
      // Shell wiring + controller declaration census
      // (declaration + the two run-start calls).
      expect(
        shellFlat,
        contains(
          '_xray.labFreshExternalStatus = '
          '() => core.refreshFresh();',
        ),
      );
      expect(_count(shellFlat, 'labFreshExternalStatus'), 1);
      // Round 10: declaration + per-probe + the
      // three run-start reads (pre-marker comparator
      // included).
      expect(_count(flat, 'labFreshExternalStatus'), 5);
      // R2191-3/R2191-4: production wiring placement —
      // the fresh/on-state/setMode-gate wiring sits
      // inside the shell's initState (before the Lab
      // page or Settings is reachable), so the
      // controller's null-callback no-shell reading
      // can never be the production reading. Moving
      // any wiring out of initState breaks this.
      final initState = _region(
        shell,
        'void initState() {',
        'void dispose() {',
      );
      expect(
        initState,
        contains(
          '_xray.labFreshExternalStatus = '
          '() => core.refreshFresh();',
        ),
      );
      expect(
        initState,
        contains(
          '_xray.labExternalOnState = '
          '() => AndroidCore.mozillaOnState();',
        ),
      );
      expect(
        initState,
        contains(
          'AndroidCore.labCancelForUserAction = () => '
          '_xray.cancelDpiLabRunForUserAction();',
        ),
      );
      expect(
        initState,
        contains(
          'AndroidCore.labRunActive = '
          '() => _xray.dpiLabRunActive;',
        ),
      );
      expect(_count(shellFlat, 'labExternalOnState'), 1);
      // Declaration + the three run-start reads
      // (round-10 pre-marker comparator included) +
      // the round-4 veto helper's read.
      expect(_count(flat, 'labExternalOnState'), 5);
      expect(
        flat,
        contains('Future<bool> Function()? labFreshExternalStatus;'),
      );
    });
  });

  group('2191 R2191-1 round 3 — native on-state + '
      'mirror adoption', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('the on-state channel reads the synchronously-'
        'set state and fails closed', () {
      final main = kt('MainActivity.kt');
      // On proven by either synchronous flag; off
      // only on a successful isOn probe; probe
      // failure is an error (Dart null -> abort).
      expect(
        main,
        contains(
          '"mozillaOnState" -> { '
          'val probed = MobileRunning.probe '
          '{ mobile.Mobile.isOn() } '
          'when { CoreService.on -> result.success(true) '
          'probed.isSuccess -> '
          'result.success(probed.getOrNull()) '
          'else -> result.error( "core_init_failed",',
        ),
      );
      expect(_count(main, '"mozillaOnState"'), 1);
      final androidCore = _flat(_src('lib/core/android_core.dart'));
      expect(
        androidCore,
        contains(
          'static Future<bool?> mozillaOnState() async { '
          'try { return await _channel.invokeMethod<bool>('
          "'mozillaOnState'); } catch (_) { return null; } }",
        ),
      );
      // Declaration + the two run-start reads in the
      // controller; one shell wiring (initState,
      // pinned above).
      expect(flat, contains('Future<bool?> Function()? labExternalOnState;'));
    });

    test('on-since stamps transitions only and clears '
        'with the session', () {
      final coreSvc = kt('CoreService.kt');
      // turnOn stamps only the off-to-on transition
      // (a duplicate preserves the session's
      // on-since); the service start stamps a system
      // restart and records adoption; turnOff and
      // onDestroy clear both.
      expect(
        coreSvc,
        contains(
          'mobile.Mobile.connect() '
          'if (!on) { onSinceMs = '
          'System.currentTimeMillis() connectGen++ } '
          'on = true',
        ),
      );
      expect(
        coreSvc,
        contains(
          'if (!on) { onSinceMs = '
          'System.currentTimeMillis() connectGen++ } '
          'on = true '
          'serviceAdoptedOnSinceMs = onSinceMs',
        ),
      );
      expect(_count(coreSvc, 'onSinceMs = 0L'), 2);
      expect(_count(coreSvc, 'serviceAdoptedOnSinceMs = 0L'), 2);
      expect(
        _count(
          coreSvc,
          'if (!on) { onSinceMs = '
          'System.currentTimeMillis() connectGen++ }',
        ),
        2,
      );
    });

    test('the marker run-start set snapshots the '
        'pre-marker session; heartbeat never does', () {
      final widget = kt('ConnectWidget.kt');
      expect(
        widget,
        contains(
          'fun setDpiLabRunning( context: Context, '
          'on: Boolean, heartbeat: Boolean = false, ) { '
          'if (on && !heartbeat) { '
          'labMarkerOnSinceAtSet = '
          'if (CoreService.on) CoreService.onSinceMs '
          'else 0L '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } '
          '} else if (!on) { '
          'labMarkerOnSinceAtSet = 0L '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } }',
        ),
      );
      // Declaration + snapshot + clear in the widget;
      // the one stand-down read in CoreService.
      expect(_count(widget, 'labMarkerOnSinceAtSet'), 3);
      expect(_count(kt('CoreService.kt'), 'labMarkerOnSinceAtSet'), 1);
      // The heartbeat distinction rides the channel:
      // Dart sends it, MainActivity forwards it, and
      // only the run heartbeat sets it.
      final androidCore = _flat(_src('lib/core/android_core.dart'));
      expect(
        androidCore,
        contains(
          "await _channel.invokeMethod<void>('setDpiLabRunning', "
          "{ 'on': on, 'heartbeat': heartbeat, });",
        ),
      );
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          'val heartbeat = '
          'call.argument<Boolean>("heartbeat") ?: false '
          'ConnectWidget.setDpiLabRunning(this, on, heartbeat)',
        ),
      );
      final dartTree = _tree('lib', '.dart');
      expect(
        _treeCount(dartTree, 'setDpiLabRunning(true, heartbeat: true)'),
        1,
      );
      expect(
        _treeFilesWith(dartTree, 'setDpiLabRunning(true, heartbeat: true)'),
        ['lib/xray/xray_controller.dart'],
      );
    });
  });

  group('2191 R2191-3 — setMode gate + whole-tree '
      'Dart census', () {
    test('setMode cancels for the user, stands down '
        'automatic, before any channel call', () {
      final androidCore = _flat(_src('lib/core/android_core.dart'));
      // The gate chained ahead of the mode channel
      // call and the setOn cycle: dropping it (the
      // round-2 shape) or moving it after the cycle
      // breaks this. Round 4: the automatic leg is
      // serialized — the in-flight flag goes up
      // synchronously at entry (the shell folds it
      // into the run-start refusal), the re-check
      // runs after EVERY await and before every
      // cycle leg, and the channel call carries
      // automatic for the native execution gates.
      // The check-then-await round-3 shape (one
      // entry check, no flag, no re-check) breaks
      // every chain below.
      expect(
        androidCore,
        contains(
          'static Future<void> setMode(String value, '
          '{bool automatic = false}) async { '
          'void standDownIfLabRun() { '
          'if (automatic && '
          '(labRunActive?.call() ?? false)) { '
          "throw StateError('lab-stand-down'); } } "
          'if (automatic) { standDownIfLabRun(); '
          'automaticSetModeInFlight = true; '
          '} else { '
          'await labCancelForUserAction?.call(); }',
        ),
      );
      expect(
        androidCore,
        contains(
          'Future<void> invokeMode() async { try { '
          'await _channel.invokeMethod<void>('
          "'setConnectionMode', "
          "{ 'mode': value, 'automatic': automatic, }); "
          '} on PlatformException catch (e) { '
          "if (e.code == 'lab_stand_down') { "
          "throw StateError('lab-stand-down'); } "
          'rethrow; } }',
        ),
      );
      // Re-check after the channel await, before
      // Dart's mode value moves; the denied cycle
      // re-checks before setOn(false), after it,
      // after the mode call, and around setOn(true).
      expect(
        androidCore,
        contains(
          'try { await invokeMode(); '
          'standDownIfLabRun(); mode.value = value; '
          '} on PlatformException catch (e) { '
          "if (e.code != 'vpn_denied') rethrow; "
          'standDownIfLabRun(); await setOn(false); '
          'standDownIfLabRun(); await invokeMode(); '
          'standDownIfLabRun(); mode.value = value; '
          'standDownIfLabRun(); await setOn(true); '
          'standDownIfLabRun(); } } finally { '
          'if (automatic) '
          'automaticSetModeInFlight = false; }',
        ),
      );
      // Entry + 6 re-checks; flag declaration + set
      // + clear here, the shell wiring is the 4th
      // site in the tree (census below).
      expect(_count(androidCore, 'standDownIfLabRun();'), 7);
      expect(_count(androidCore, 'automaticSetModeInFlight'), 3);
      expect(
        androidCore,
        contains('static bool automaticSetModeInFlight = false;'),
      );
      // The shell folds the flag into the run-start
      // connect-in-flight refusal (initState wiring,
      // beside the other Lab callbacks).
      expect(
        shellFlat,
        contains(
          '_xray.labExternalConnectInFlight = () => '
          '_anyEngineConnecting || _chainRunning || '
          '_emergencyRunning || '
          'AndroidCore.automaticSetModeInFlight;',
        ),
      );
      expect(
        androidCore,
        contains('static Future<void> Function()? labCancelForUserAction;'),
      );
      expect(androidCore, contains('static bool Function()? labRunActive;'));
    });

    test('every Dart setMode/setOn start entry is '
        'censused whole-tree', () {
      final dartTree = _tree('lib', '.dart');
      // setMode callers: the two Settings surfaces
      // (user — gated inside setMode) and the shell's
      // first-run defaults (the one automatic caller).
      expect(_treeCount(dartTree, 'AndroidCore.setMode('), 3);
      expect(_treeFilesWith(dartTree, 'AndroidCore.setMode('), [
        'lib/ui/ember/ember_settings.dart',
        'lib/ui/ember/ember_shell.dart',
        'lib/ui/settings_page.dart',
      ]);
      expect(_treeCount(dartTree, "setMode('vpn', automatic: true)"), 1);
      expect(_treeFilesWith(dartTree, "setMode('vpn', automatic: true)"), [
        'lib/ui/ember/ember_shell.dart',
      ]);
      // setOn(true) start entries: setMode's gated
      // cycle plus the shell's three gated Mozilla
      // connects — a new Dart start entry anywhere
      // breaks the count.
      expect(_treeCount(dartTree, 'setOn(true)'), 4);
      expect(_treeFilesWith(dartTree, 'setOn(true)'), [
        'lib/core/android_core.dart',
        'lib/ui/ember/ember_shell.dart',
      ]);
      // Every core.setOn( entry in any form (variable
      // arguments included): the shell's five gated
      // calls and the desktop overview's two (Android
      // routes to EmberShell, never the overview).
      expect(_treeCount(dartTree, 'core.setOn('), 7);
      expect(_treeFilesWith(dartTree, 'core.setOn('), [
        'lib/ui/ember/ember_shell.dart',
        'lib/ui/overview_page.dart',
      ]);
      // AndroidCore.setOn itself: the definition, the
      // setMode cycle's two calls, and main's turnOn
      // tear-off into CoreController (whose callers
      // are the shell connects above and the desktop
      // overview).
      expect(_treeCount(dartTree, 'AndroidCore.setOn'), 1);
      expect(_treeFilesWith(dartTree, 'AndroidCore.setOn'), ['lib/main.dart']);
      // The gate hooks are wired exactly once, in the
      // shell (initState placement pinned above).
      expect(_treeCount(dartTree, 'AndroidCore.labCancelForUserAction ='), 1);
      expect(_treeCount(dartTree, 'AndroidCore.labRunActive ='), 1);
      // Round 4: regex census — a Dart alias entry
      // (`c.setOn(v)`, `final f = core.setOn;`,
      // an aliased import's setMode) passed every
      // substring count above. Every setOn( call /
      // definition and every setOn token in lib/,
      // exact: the 6 platform definitions + the
      // core definition, the gated shell/overview/
      // setMode calls, the other engines' platform
      // calls, and main's tear-off (the token-only
      // sites). A new entry in any spelling breaks
      // a count; a new file importing the Mozilla
      // entry modules breaks the import census.
      // PIN UPDATED by build 2192: the real-check
      // phase no longer opens a brief test session,
      // so its setOn( call is gone — 23->22 calls,
      // 25->24 tokens, same file set.
      expect(_treeRegexCount(dartTree, r'\bsetOn\s*\('), 22);
      expect(_treeRegexCount(dartTree, r'\bsetOn\b'), 24);
      expect(_treeRegexFiles(dartTree, r'\bsetOn\b'), [
        'lib/core/android_core.dart',
        'lib/core/core_controller.dart',
        'lib/lantern/lantern_controller.dart',
        'lib/lantern/lantern_platform.dart',
        'lib/main.dart',
        'lib/openvpn/openvpn_controller.dart',
        'lib/openvpn/openvpn_platform.dart',
        'lib/psiphon/psiphon_controller.dart',
        'lib/psiphon/psiphon_platform.dart',
        'lib/ui/ember/ember_shell.dart',
        'lib/ui/overview_page.dart',
        'lib/urnetwork/ur_engine_controller.dart',
        'lib/urnetwork/ur_platform.dart',
        'lib/xray/xray_controller.dart',
        'lib/xray/xray_platform.dart',
      ]);
      expect(_treeRegexCount(dartTree, r'\bsetMode\s*\('), 4);
      expect(_treeRegexCount(dartTree, r'\bsetMode\b'), 4);
      expect(_treeCount(dartTree, 'android_core.dart'), 36);
      expect(_treeCount(dartTree, 'core_controller.dart'), 22);
      // The serialization flag: declaration + set +
      // clear in AndroidCore, the one shell read.
      expect(_treeCount(dartTree, 'automaticSetModeInFlight'), 4);
      expect(_treeFilesWith(dartTree, 'automaticSetModeInFlight'), [
        'lib/core/android_core.dart',
        'lib/ui/ember/ember_shell.dart',
      ]);
    });
  });

  group('2191 R2191-1/R2191-3 round 4 — landing '
      'cancels, on-state vetoes, automatic gates', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('the adopted landing advances the shared '
        'sequence; Dart absorbs or cancels by timing', () {
      // Native: the landing note is the shade-stop
      // sequence advance itself (marker-gated,
      // locked increment — one mechanism, no second
      // counter to drift), called exactly once in
      // the tree, from the adopted leg (chained in
      // the round-2 test above, before the claim).
      final widget = kt('ConnectWidget.kt');
      expect(
        widget,
        contains(
          'fun noteLabUserConnectLanding(context: Context): '
          'Boolean = noteLabNotificationStop(context)',
        ),
      );
      final native = _nativeTree();
      expect(_treeCount(native, 'noteLabUserConnectLanding'), 2);
      expect(_treeFilesWith(native, 'noteLabUserConnectLanding'), [
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'ConnectWidget.kt',
        'android/app/src/main/kotlin/com/ralysnd/ember/'
            'CoreService.kt',
      ]);
      // The duplicate leg is unchanged: foreground,
      // breadcrumb, sticky return — no advance, no
      // undo, no claim (stable borrowed session).
      final coreSvc = kt('CoreService.kt');
      expect(
        coreSvc,
        contains(
          'if (serviceAdoptedOnSinceMs == onSinceMs) { '
          'startInForeground() CrashLog.breadcrumb( '
          'this, '
          '"mozilla:service-start-lab-duplicate", ) '
          'return START_STICKY }',
        ),
      );
      // Dart timing: delivery before both run-start
      // reads is absorbed (the seq compare is part
      // of the identity check, and the baseline is
      // atStart's snapshot, assigned only after the
      // stability abort); delivery after the
      // baseline advances past it and the per-probe
      // check cancels before the verdict funnel.
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      _before(
        run,
        '_labRunStartChanged(firstRead, atStart)',
        '_labOtherStopSeqAtRunStart = atStart.labUserStopSeq;',
      );
      expect(flat, contains('before.labUserStopSeq != after.labUserStopSeq'));
      final probe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        probe,
        contains(
          'if (_dpiLabRunning && '
          '_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          'return; }',
        ),
      );
      // PIN REPLACED by build 2192: the phase no
      // longer borrows the tunnel, so the in-check
      // prep/judge/settle/post-fetch legs are gone
      // with the brief test session they judged.
      // The one remaining phase leg is begin: a
      // stop/landing advance in its sample cancels
      // the run and refuses the phase BEFORE it
      // opens (no candidate grades over a landed
      // session), and realPathCheck itself opens
      // no session to judge (throwaway-core SOCKS
      // fetch only, cancel latch re-read after it).
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'if (_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          '_labRealPhaseRefused = true; '
          'return false; }',
        ),
      );
      _before(
        begin,
        '_labNativeStopAdvanced(sample)',
        '_labRealPhaseOpen = true;',
      );
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      expect(
        check,
        contains(
          'await XrayPlatform.socksPathFetch( '
          'config: config, url: dpiLabRealCheckUrl, '
          'minBytes: dpiLabRealCheckMinBytes, '
          'timeoutMs: dpiLabRealCheckTimeoutMs, ); '
          'if (_dpiLabCancelRequested) return null;',
        ),
      );
      expect(check, isNot(contains('_labNativeStopAdvanced(')));
      expect(check, isNot(contains('XrayPlatform.setOn(')));
      // Definition + per-probe + poll + begin = 4;
      // a dropped leg breaks it.
      expect(_count(flat, '_labNativeStopAdvanced('), 4);
    });

    test('PIN REPLACED by build 2192 — the phase '
        'never borrows: foreign/unreadable refused '
        'at begin, no setOn/disconnect/connecting', () {
      // The on-state helper whole survives for the
      // per-probe judge (null callback reads off
      // (no-shell), a failed/throwing read is null
      // and the probe cancels fail-closed on it);
      // the borrow/restore/pre-dial vetoes that
      // also read it are deleted with the borrow.
      expect(
        flat,
        contains(
          'Future<bool?> _labExternalOn() async { '
          'final read = labExternalOnState; '
          'if (read == null) return false; '
          'try { return await read(); } catch (_) { '
          'return null; } }',
        ),
      );
      // Definition + per-probe read, exact.
      expect(_count(flat, '_labExternalOn()'), 2);
      // The borrow/restore machinery is gone whole:
      // no disconnect-borrow, no restore dial state,
      // no test-session identity, no snapshot-
      // present veto helper anywhere in the file.
      for (final gone in [
        '_labBorrowDisconnect',
        '_labCancelWasStop',
        '_labRestoreStopRequested',
        '_labTestSessionSinceMs',
        '_labTestSessionGen',
        '_labRealRestoreProfileId',
        '_labRealPhaseGen',
        '_labSnapshotEnginePresent',
        '_beginRealPathPhaseInner',
      ]) {
        expect(_count(flat, gone), 0, reason: gone);
      }
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      // Begin refuses, in order, before the phase
      // opens: already-open/cancelled, unreadable
      // sample (fail-closed), stop-advanced
      // (cancels), foreign transport, cancelled
      // again — then flags + journal + notify only.
      // PIN UPDATED by build 2192 adversarial:
      // the foreign leg is simplified — any
      // transport not owned by an Ember Xray/
      // Bridge session refuses; external engines
      // and baseline snapshots do not exempt it.
      expect(
        begin,
        contains(
          'if (_labRealPhaseOpen || '
          '_dpiLabCancelRequested) { '
          '_labRealPhaseRefused = true; '
          'return false; } '
          'final sample = await _labStateSample(); '
          'if (_labSampleFailed(sample)) { '
          '_labRealPhaseRefused = true; '
          "diagnostics.add( 'dpilab', "
          "'The real check could not run: the "
          "session state ' "
          "'could not be read.', ok: false, ); "
          'return false; } '
          'if (_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect(stopOrigin: true); '
          '_labRealPhaseRefused = true; '
          'return false; }',
        ),
      );
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true; '
          "diagnostics.add( 'dpilab', "
          "'The real check could not run: another "
          "app\\'s VPN ' "
          "'is holding the tunnel, so the "
          "candidates stay ' "
          "'unverified.', ok: false, ); "
          'return false; } '
          // PIN UPDATED 2192 (adversarial r4): the
          // final re-check also refuses an EMPTY
          // run fingerprint.
          'if (_dpiLabCancelRequested || '
          '_dpiLabRunFp.isEmpty) { '
          '_labRealPhaseRefused = true; '
          'return false; } '
          '_labRealPhaseOpen = true; '
          '_labRealCheckActive = true; ',
        ),
      );
      _before(begin, '_labSampleFailed(sample)', '_labRealPhaseOpen = true;');
      _before(begin, 'sample.vpnTransportUp', '_labRealPhaseOpen = true;');
      expect(begin, contains('notifyListeners(); return true;'));
      // End clears flags + progress and notifies —
      // nothing was borrowed, nothing restored.
      // PIN UPDATED by build 2192 adversarial:
      // an unowned zapret proxy stops first (no
      // orphaned desync proxy); a live session's
      // proxy (strategy stamped) is left alone.
      // PIN UPDATED 2192 (adversarial r4): the
      // stop is ownership AND not-connecting
      // guarded — a session mid-connect through
      // the proxy keeps it.
      expect(
        end,
        contains(
          'if (!_labRealPhaseOpen) return; '
          'if (_sessionZapretStrategy.isEmpty && '
          '!connecting) { '
          'try { await ZapretPlatform.stop(); } '
          'catch (_) { } } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          'notifyListeners();',
        ),
      );
      // The whole phase surface (begin/end/check)
      // never touches the user's session: no setOn,
      // no disconnect/stop, no connecting stamp, no
      // restore dial. PIN UPDATED by build 2192
      // adversarial: end takes no sample; begin's
      // refusal sample and the check's head
      // re-validation sample are exactly one each.
      for (final region in [begin, end, check]) {
        expect(region, isNot(contains('setOn(')));
        expect(region, isNot(contains('disconnect(')));
        expect(region, isNot(contains('_stopTunnel')));
        expect(region, isNot(contains('connecting = true')));
        expect(region, isNot(contains('connecting = false')));
        expect(region, isNot(contains('_labRestoreDial')));
        expect(region, isNot(contains('_labExternalOn()')));
      }
      expect(end, isNot(contains('_labStateSample()')));
      expect(_count(begin, '_labStateSample()'), 1);
      // PIN UPDATED 2192 (adversarial r5): head +
      // post-fetch samples.
      expect(_count(check, '_labStateSample()'), 2);
    });

    test('automatic mode change stands down at '
        'native execution, handler and reconnect', () {
      // Handler: automatic + fresh marker -> error
      // before the denied check and before any pref
      // write / reconnect; Dart maps the code to
      // lab-stand-down (pinned above), so the
      // defaults flag stays unset and a later launch
      // retries. User calls carry automatic=false
      // and are untouched.
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          'val automatic = '
          'call.argument<Boolean>("automatic") == true '
          'if (automatic && '
          'ConnectWidget.dpiLabRunning(this) ) { '
          'result.error( "lab_stand_down", '
          '"a DPI Lab run is active", null, ) '
          '} else if (CoreService.on && '
          'mode == CoreService.MODE_VPN && '
          'VpnService.prepare(this) != null) {',
        ),
      );
      expect(
        main,
        contains(
          'CoreService.setConnectionMode( this, mode, '
          'automatic, )',
        ),
      );
      expect(_count(main, '"lab_stand_down"'), 1);
      // The stamp rides setConnectionMode into the
      // reconnect intent; other reconnect callers
      // (app routing, user) default unstamped.
      final coreSvc = kt('CoreService.kt');
      expect(
        coreSvc,
        contains(
          'fun setConnectionMode( context: Context, '
          'mode: String, automatic: Boolean = false, ) {',
        ),
      );
      expect(coreSvc, contains('reconnect(context, automatic)'));
      expect(
        coreSvc,
        contains(
          'fun reconnect( context: Context, '
          'automatic: Boolean = false, ) { '
          'if (!on) return context.startService( '
          'Intent(context, CoreService::class.java) '
          '.setAction(ACTION_RECONNECT) '
          '.putExtra(EXTRA_AUTOMATIC_RECONNECT, '
          'automatic), ) }',
        ),
      );
      // Execution gate before the claim: a queued
      // automatic reconnect landing mid-run neither
      // displaces nor churns the borrowed session.
      expect(
        coreSvc,
        contains(
          'if (intent?.action == ACTION_RECONNECT && '
          'intent.getBooleanExtra( '
          'EXTRA_AUTOMATIC_RECONNECT, false, ) && '
          'ConnectWidget.dpiLabRunning(this) ) { '
          'CrashLog.breadcrumb( this, '
          '"mozilla:reconnect-lab-stand-down", ) '
          'return START_STICKY }',
        ),
      );
      _before(
        coreSvc,
        '"mozilla:reconnect-lab-stand-down"',
        'EngineClaim.claim(this, EngineClaim.MOZILLA)',
      );
      // Declaration + stamp + gate read, exact; the
      // reconnect census (definition + mode +
      // appRouting x2) and setConnectionMode census
      // (definition + handler) whole-tree.
      expect(_count(coreSvc, 'EXTRA_AUTOMATIC_RECONNECT'), 3);
      final native = _nativeTree();
      expect(_treeRegexCount(native, r'\breconnect\s*\('), 4);
      expect(_treeRegexCount(native, r'\bsetConnectionMode\b'), 3);
    });
  });

  group('2191 R2191-4 — bounded fresh phase', () {
    test('every run-start read races the deadline and '
        'the cancel latch', () {
      // The helper whole: null read proven-absent,
      // entry cancel/deadline refusal, 50 ms race
      // loop, error/cancel unproven. Awaiting the
      // read directly (the unjudged-latch shape)
      // breaks this chain.
      expect(
        flat,
        contains(
          'Future<({bool ok, T value})> _labBoundedRead<T>( '
          'Future<T> Function()? read, T absent, '
          'DateTime deadline, '
          'bool Function()? isCancelled, ) async { '
          'bool cancelled() => _dpiLabCancelRequested || '
          '(isCancelled?.call() ?? false); '
          'if (read == null) return (ok: true, value: absent); '
          'if (cancelled() || '
          'DateTime.now().isAfter(deadline)) { '
          'return (ok: false, value: absent); } '
          'var done = false; T? result; Object? error; '
          'unawaited( Future<T>.sync(read).then( (v) { '
          'done = true; result = v; }, '
          'onError: (Object e) { done = true; error = e; }, '
          '), ); while (!done) { '
          'if (cancelled() || '
          'DateTime.now().isAfter(deadline)) { '
          'return (ok: false, value: absent); } '
          'await Future<void>.delayed('
          'const Duration(milliseconds: 50)); } '
          'if (error != null || cancelled()) { '
          'return (ok: false, value: absent); } '
          'return (ok: true, value: result as T); }',
        ),
      );
      // Definition + the thirteen run-start reads
      // (round 7 added the engine-snapshot read,
      // round 8 its pre-settle twin, round 9 the
      // pre-marker comparator sample, round 10 the
      // fresh/on/identity comparators + post-settle
      // identity).
      expect(_count(flat, '_labBoundedRead'), 14);
    });
  });

  group('2191 R2191-1/R2191-3 round 5 — post-dial '
      'judgement, proven advance, revoke, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));
    const ember = 'android/app/src/main/kotlin/com/ralysnd/ember/';

    test('PIN REPLACED by build 2192 — no restore '
        'dial to judge: end clears flags, the check '
        'grades by throwaway-core fetch only', () {
      // The post-dial landing/on-state judgement
      // judged the restore dial's landed session;
      // with no borrow there is no dial, no landed
      // sample and no journal-over-restore. End
      // stops an unowned zapret proxy, then is
      // flag/progress clearing only (exact chain,
      // PIN UPDATED by build 2192 adversarial),
      // and the check's verdict comes from the
      // throwaway core's SOCKS fetch, cancel latch
      // re-read on both sides of it.
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      expect(
        end,
        contains(
          'Future<void> endRealPathPhase() async { '
          'if (!_labRealPhaseOpen) return; '
          'if (_sessionZapretStrategy.isEmpty && '
          // PIN UPDATED 2192 (adversarial r4): zap stop
          // guarded by session-empty + !connecting
          // (the controller field).
          '!connecting) { '
          'try { await ZapretPlatform.stop(); } '
          'catch (_) { } } '
          '_labRealPhaseOpen = false; '
          '_labRealCheckActive = false; '
          "_labProgressCandidateId = ''; "
          "_labProgressPhase = ''; "
          '_labHeldCandidateIds.clear(); '
          'notifyListeners(); }',
        ),
      );
      expect(end, isNot(contains('_labStateSample()')));
      expect(end, isNot(contains('_labExternalOn()')));
      expect(end, isNot(contains('_labRestoreDial = true')));
      expect(end, isNot(contains('diagnostics.add(')));
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      expect(
        check,
        contains(
          'if (!_labRealPhaseOpen || '
          '_dpiLabCancelRequested) return null;',
        ),
      );
      // PIN UPDATED by build 2192 adversarial:
      // head re-validation per candidate, in
      // order — native stop seq (cancel latch
      // re-read), network fingerprint (a changed
      // network stops the check unverified), then
      // the state sample (unreadable or foreign
      // transport refuses) — all before any
      // zapret/core work, so a mid-post-pass
      // switch/landing never grades later
      // candidates on the wrong network.
      expect(
        check,
        contains(
          'await _checkLabNativeStopSeq(); '
          'if (_dpiLabCancelRequested) return null; '
          'await refreshNetworkFingerprint(); '
          'if (_dpiLabRunFp.isNotEmpty && '
          'networkFp.isNotEmpty && '
          'networkFp != _dpiLabRunFp) { '
          "diagnostics.add( 'dpilab', "
          "'The real check stopped: the network "
          "changed ' "
          "'during the run, so the remaining "
          "strategies ' "
          "'stay unverified.', ok: false, ); "
          'return null; } '
          'final phaseSample = await _labStateSample(); '
          'if (_labSampleFailed(phaseSample) || '
          '(phaseSample.vpnTransportUp && '
          '!phaseSample.running && '
          '!phaseSample.bridgeRunning)) { ',
        ),
      );
      _before(check, '_checkLabNativeStopSeq()', 'refreshNetworkFingerprint()');
      _before(check, 'refreshNetworkFingerprint()', '_labStateSample()');
      _before(check, '_labSampleFailed(phaseSample)', 'socksPathFetch(');
      expect(
        check,
        contains(
          'final r = await XrayPlatform.socksPathFetch( '
          'config: config, url: dpiLabRealCheckUrl, '
          'minBytes: dpiLabRealCheckMinBytes, '
          'timeoutMs: dpiLabRealCheckTimeoutMs, ); '
          'if (_dpiLabCancelRequested) return null; '
          // PIN UPDATED 2192 (adversarial r5): the
          // run fingerprint is re-validated AFTER
          // the fetch, before judging — a network
          // switch during it grades unverified; the
          // post-fetch transport sample + empty-fp
          // null refuse a foreign landing too.
          'await refreshNetworkFingerprint(); '
          'final postSample = await _labStateSample(); '
          'if (networkFp.isEmpty || '
          'networkFp != _dpiLabRunFp || '
          '_labSampleFailed(postSample) || '
          '(postSample.vpnTransportUp && '
          '!postSample.running && '
          '!postSample.bridgeRunning)) { '
          "diagnostics.add( 'dpilab', "
          "'The real check ran across a network "
          "change, so ' "
          "'the candidate stays unverified.', "
          'ok: false, ); return null; } '
          "if (r == null || r.error == 'core') {",
        ),
      );
      expect(check, contains('return RealPathOutcome.pass(r.ms);'));
      // PIN UPDATED 2192 (adversarial r4): the
      // check's finally zap release is ownership
      // AND not-connecting guarded.
      expect(
        check,
        contains(
          '} finally { if (zapStarted && '
          '_sessionZapretStrategy.isEmpty && '
          '!connecting) { try { '
          'await ZapretPlatform.stop(); }',
        ),
      );
      expect(check, isNot(contains('setOn(')));
      expect(check, isNot(contains('disconnect(')));
      expect(check, isNot(contains('_stopTunnel')));
      expect(check, isNot(contains('connecting = true')));
      expect(check, isNot(contains('connecting = false')));
      // The new channel method the fetch rides:
      // wrapper literal in Dart, handler in native,
      // each exactly once.
      final platform = _flat(_src('lib/xray/xray_platform.dart'));
      expect(_count(platform, "'xraySocksPathFetch'"), 1);
      expect(_count(platform, "'xrayLiveSocksFetch'"), 1);
      final main = kt('MainActivity.kt');
      expect(_count(main, '"xraySocksPathFetch"'), 1);
      expect(_count(main, '"xrayLiveSocksFetch"'), 1);
    });

    test('the seq advance is proven; corrupt never '
        'coerces; unproven landing stands down', () {
      final widget = kt('ConnectWidget.kt');
      // Whole note chained: marker gate, readable
      // previous or NO write (unproven), write, and
      // a re-read strictly greater than previous as
      // the only true. The coercion shape
      // (coerceAtLeast(0L) + 1) and the swallowed
      // Unit shape both break this.
      expect(
        widget,
        contains(
          'fun noteLabNotificationStop(context: Context): '
          'Boolean { if (!dpiLabRunning(context)) '
          'return false return try { '
          'synchronized(labStopSeqMonitor) {',
        ),
      );
      expect(
        widget,
        contains(
          'val previous = labUserStopSeq(context) '
          'if (previous < 0L || '
          'previous == Long.MAX_VALUE ) { false } else { '
          'val next = previous + 1L '
          'AtomicFile.writeText( '
          'labStopSeqFile(context), next.toString(), ) '
          'labUserStopSeq(context) > previous }',
        ),
      );
      expect(widget, isNot(contains('coerceAtLeast(0L)')));
      expect(
        widget,
        contains(
          '} catch (e: Exception) { Log.w(TAG, '
          '"noting a Lab shade stop failed", e) false } }',
        ),
      );
      // Landing forwards the proof; the adopted leg
      // claims only on it (chained in the round-2
      // test) — unproven stands down with the undo
      // before the claim, exactly once.
      final coreSvc = kt('CoreService.kt');
      expect(
        coreSvc,
        contains(
          'if (!ConnectWidget.'
          'noteLabUserConnectLanding(this)) { '
          'startInForeground() CrashLog.breadcrumb( '
          'this, '
          '"mozilla:service-start-lab-adopted-unproven", '
          ') ConnectWidget.openApp(this) turnOff(this) '
          'return START_NOT_STICKY }',
        ),
      );
      _before(
        coreSvc,
        '"mozilla:service-start-lab-adopted-unproven"',
        'EngineClaim.claim(this, EngineClaim.MOZILLA)',
      );
      expect(_count(coreSvc, 'ConnectWidget.openApp(this)'), 3);
    });

    test('every VpnService onRevoke advances the '
        'sequence before teardown', () {
      // Census: exactly the 7 VpnServices override
      // onRevoke, each notes the marker-gated
      // advance, and the note precedes its teardown
      // (turnOff / stopTunnel / stopBridge /
      // userStopped+worker stop). A new VpnService
      // or a dropped note breaks a count or chain.
      final native = _nativeTree();
      expect(_treeRegexCount(native, r'override fun onRevoke\s*\('), 7);
      expect(_treeRegexFiles(native, r'override fun onRevoke\s*\('), [
        '${ember}BridgeVpnService.kt',
        '${ember}CoreService.kt',
        '${ember}LanternVpnService.kt',
        '${ember}OpenVpnService.kt',
        '${ember}PsiphonVpnService.kt',
        '${ember}UrVpnService.kt',
        '${ember}XrayVpnService.kt',
      ]);
      // Definition in ConnectWidget + 7 call sites.
      expect(_treeCount(native, 'noteLabRevokeStop'), 8);
      expect(_treeFilesWith(native, 'noteLabRevokeStop'), [
        '${ember}BridgeVpnService.kt',
        '${ember}ConnectWidget.kt',
        '${ember}CoreService.kt',
        '${ember}LanternVpnService.kt',
        '${ember}OpenVpnService.kt',
        '${ember}PsiphonVpnService.kt',
        '${ember}UrVpnService.kt',
        '${ember}XrayVpnService.kt',
      ]);
      final widget = kt('ConnectWidget.kt');
      expect(
        widget,
        contains(
          'fun noteLabRevokeStop(context: Context) { '
          'noteLabNotificationStop(context) }',
        ),
      );
      for (final name in [
        'LanternVpnService.kt',
        'OpenVpnService.kt',
        'PsiphonVpnService.kt',
        'UrVpnService.kt',
      ]) {
        expect(
          kt(name),
          contains(
            'override fun onRevoke() { '
            'ConnectWidget.noteLabRevokeStop(this) '
            'stopTunnel()',
          ),
          reason: name,
        );
      }
      expect(
        kt('CoreService.kt'),
        contains(
          'ConnectWidget.noteLabRevokeStop(this) '
          'turnOff(this) } override fun onDestroy()',
        ),
      );
      expect(
        kt('BridgeVpnService.kt'),
        contains(
          'override fun onRevoke() { '
          'ConnectWidget.noteLabRevokeStop(this)',
        ),
      );
      final bridgeRevoke = _region(
        _src('${ember}BridgeVpnService.kt'),
        'override fun onRevoke()',
        'override fun onDestroy()',
      );
      _before(bridgeRevoke, 'noteLabRevokeStop(this)', 'stopBridge()');
      expect(
        kt('XrayVpnService.kt'),
        contains(
          'ConnectWidget.noteLabRevokeStop(this) '
          'userStopped = true',
        ),
      );
    });

    test('census: no component-name / split-extra / '
        'service start entry outside the allowlist', () {
      // Round 5 shapes, all previously passing: an
      // explicit ComponentName(ctx, "…CoreService")
      // + split-string DART_START extra +
      // startForegroundService (no turnOn /
      // CoreService::class token); legacy
      // addAction(0, "Start", pi) inside apply { }
      // (no leading dot) fired by getForegroundService
      // / getBroadcast. Every start-entry verb is
      // now counted whole-tree (main+debug+profile)
      // with exact counts and file allowlists, so
      // any of those shapes anywhere breaks a pin.
      final native = _nativeTree();
      expect(_treeRegexCount(native, r'\bstartService\s*\('), 22);
      expect(_treeRegexFiles(native, r'\bstartService\s*\('), [
        '${ember}BridgeVpnService.kt',
        '${ember}CoreService.kt',
        '${ember}EngineClaim.kt',
        '${ember}LanternVpnService.kt',
        '${ember}OpenVpnService.kt',
        '${ember}PsiphonVpnService.kt',
        '${ember}UrVpnService.kt',
        '${ember}XrayVpnService.kt',
      ]);
      expect(_treeRegexCount(native, r'\bstartForegroundService\s*\('), 9);
      expect(_treeRegexFiles(native, r'\bstartForegroundService\s*\('), [
        '${ember}BridgeVpnService.kt',
        '${ember}CoreService.kt',
        '${ember}LanternVpnService.kt',
        '${ember}OpenVpnService.kt',
        '${ember}PsiphonVpnService.kt',
        '${ember}UrVpnService.kt',
        '${ember}XrayVpnService.kt',
      ]);
      expect(_treeRegexCount(native, r'\bbindService\s*\('), 0);
      // ComponentName: widget ids, QS listening
      // state, launcher-icon aliases — 4 constructions
      // (+2 imports), none naming a service; the
      // intent-component setters and the bare
      // Intent() a component start needs are absent.
      expect(_treeRegexCount(native, r'\bComponentName\s*\('), 4);
      expect(_treeRegexCount(native, r'\bComponentName\b'), 6);
      expect(_treeRegexFiles(native, r'\bComponentName\b'), [
        '${ember}ConnectWidget.kt',
        '${ember}MainActivity.kt',
        '${ember}QuickTile.kt',
      ]);
      expect(_treeRegexCount(native, r'\bsetComponent\s*\('), 0);
      expect(_treeRegexCount(native, r'\bsetClassName\s*\('), 0);
      expect(_treeRegexCount(native, r'\bsetClass\s*\('), 0);
      expect(_treeRegexCount(native, r'\.component\s*='), 0);
      expect(_treeCount(native, 'Intent()'), 0);
      expect(
        _treeRegexCount(
          native,
          r'"com\.ralysnd\.ember\.(CoreService|\w*VpnService)"',
        ),
        0,
      );
      // The origin extra: one literal definition,
      // stamped/read only through the constant; a
      // split-string putExtra anywhere new breaks
      // the putExtra census (and a whole literal
      // breaks the literal count).
      expect(_treeCount(native, '"com.ralysnd.ember.DART_START"'), 1);
      expect(_treeCount(native, 'DART_START'), 4);
      expect(_treeRegexCount(native, r'\bputExtra\s*\('), 97);
      // PendingIntent factories, every kind: a
      // notification start fired by
      // getForegroundService / a new getBroadcast
      // breaks the exact split (9+13+1+0 = 23).
      expect(_treeRegexCount(native, r'PendingIntent\.get\w+\s*\('), 23);
      expect(_treeRegexCount(native, r'PendingIntent\.getService\s*\('), 9);
      expect(_treeRegexCount(native, r'PendingIntent\.getActivity\s*\('), 13);
      expect(_treeRegexCount(native, r'PendingIntent\.getBroadcast\s*\('), 1);
      expect(
        _treeRegexCount(native, r'PendingIntent\.getForegroundService\s*\('),
        0,
      );
      // addAction in ANY form (legacy apply { }
      // included), exact — same 13 as the dotted
      // census in the round-2 group.
      expect(_treeRegexCount(native, r'\baddAction\s*\('), 13);
    });

    test('census: exact manifest set, no service-alias, '
        'no debug/profile/library service', () {
      // Every AndroidManifest.xml under android/
      // outside build output — a library module's
      // merged manifest or a debug/profile service
      // (exported alias forwarding forged extras to
      // a VpnService) breaks the exact list or the
      // alias/service absence pins.
      final manifests = [
        for (final e in Directory('android').listSync(recursive: true))
          if (e is File &&
              e.path.endsWith('AndroidManifest.xml') &&
              !e.path.contains('/build/'))
            e.path,
      ]..sort();
      expect(manifests, [
        'android/app/src/debug/AndroidManifest.xml',
        'android/app/src/main/AndroidManifest.xml',
        'android/app/src/profile/AndroidManifest.xml',
      ]);
      for (final path in manifests) {
        final m = _src(path);
        expect(m, isNot(contains('<service-alias')), reason: path);
        expect(m, isNot(contains('targetService')), reason: path);
        if (!path.contains('/main/')) {
          expect(m, isNot(contains('<service')), reason: path);
          expect(m, isNot(contains('BIND_VPN_SERVICE')), reason: path);
          expect(m, isNot(contains('android:exported')), reason: path);
        }
      }
      // Main: the exact service set; only the QS
      // tile service is exported (the 7 VpnServices'
      // exported=false is pinned in round 2).
      final main = _src('android/app/src/main/AndroidManifest.xml');
      final svcBlocks = RegExp(
        r'<service\b.*?</service>|<service\b[^>]*/>',
        dotAll: true,
      ).allMatches(main).map((m) => m.group(0)!).toList();
      final svcNames = [
        for (final b in svcBlocks)
          RegExp(r'android:name="([^"]+)"').firstMatch(b)!.group(1),
      ]..sort();
      expect(svcNames, [
        '.BridgeVpnService',
        '.CoreService',
        '.LanternVpnService',
        '.OpenVpnService',
        '.PsiphonVpnService',
        '.QuickTile',
        '.UrVpnService',
        '.XrayVpnService',
      ]);
      for (final b in svcBlocks) {
        if (b.contains('.QuickTile')) {
          expect(b, contains('android:exported="true"'), reason: b);
        } else {
          expect(b, contains('android:exported="false"'), reason: b);
        }
      }
    });

    test('census: Dart channel surface — no split-string '
        'setOn entry', () {
      // A MethodChannel(…).invokeMethod('set'+'On', …)
      // carried no setOn token and passed every
      // round-4 pin. Now: the 'setOn' literal exists
      // exactly once (AndroidCore's gated call), no
      // invokeMethod first argument is a string
      // concatenation, and the whole channel surface
      // (MethodChannel constructions, app/android
      // names, invokeMethod sites) is exact — a new
      // channel entry in any spelling breaks a count.
      final dartTree = _tree('lib', '.dart');
      expect(_treeCount(dartTree, "'setOn'"), 1);
      expect(_treeFilesWith(dartTree, "'setOn'"), [
        'lib/core/android_core.dart',
      ]);
      expect(_treeCount(dartTree, '"setOn"'), 0);
      expect(
        _treeRegexCount(
          dartTree,
          r"""invokeMethod[^;]{0,80}?\(\s*'[^']*'\s*\+""",
        ),
        0,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'''invokeMethod[^;]{0,80}?\(\s*"[^"]*"\s*\+''',
        ),
        0,
      );
      expect(_treeRegexCount(dartTree, r'\bMethodChannel\s*\('), 30);
      expect(_treeCount(dartTree, "'app/android'"), 25);
      expect(_treeRegexCount(dartTree, r'\binvokeMethod\b'), 116);
    });
  });

  group('2191 R2191-1/R2191-3 round 6 — seq repair, '
      'external disappearance, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));
    const ember = 'android/app/src/main/kotlin/com/ralysnd/ember/';

    test('corrupt/MAX seq repaired only with no fresh '
        'marker, before the marker write', () {
      final widget = kt('ConnectWidget.kt');
      // Run-start set (non-heartbeat) and clear both
      // repair ONLY when no fresh marker is up, and
      // the repair precedes the marker write (val now
      // / AtomicFile) — so it lands before Dart's
      // baseline snapshot and can never reset under a
      // live baseline. A heartbeat set takes neither
      // branch. Dropping the fresh-marker guard,
      // repairing on heartbeat, or moving the repair
      // after the marker write breaks the chain.
      expect(
        widget,
        contains(
          'if (on && !heartbeat) { '
          'labMarkerOnSinceAtSet = '
          'if (CoreService.on) CoreService.onSinceMs '
          'else 0L '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } '
          '} else if (!on) { '
          'labMarkerOnSinceAtSet = 0L '
          'if (!dpiLabRunning(context)) { '
          'repairLabStopSeq(context) } } '
          'val now = System.currentTimeMillis()',
        ),
      );
      // The repair itself: same two-level lock as the
      // note, resets ONLY an unreadable/exhausted
      // value to the sane baseline 0, leaves a
      // readable advanceable value untouched.
      expect(
        widget,
        contains(
          'private fun repairLabStopSeq(context: '
          'Context) { try { '
          'synchronized(labStopSeqMonitor) {',
        ),
      );
      expect(
        widget,
        contains(
          'val previous = labUserStopSeq(context) '
          'if (previous < 0L || '
          'previous == Long.MAX_VALUE ) { '
          'AtomicFile.writeText( '
          'labStopSeqFile(context), "0", ) }',
        ),
      );
      // Definition + exactly the two guarded calls,
      // nowhere else in the native tree.
      final native = _nativeTree();
      expect(_treeCount(native, 'repairLabStopSeq'), 3);
      expect(_treeFilesWith(native, 'repairLabStopSeq'), [
        '${ember}ConnectWidget.kt',
      ]);
      // The shell-start clear that carries the second
      // repair leg exists exactly once in the shell.
      expect(_count(shellFlat, 'setDpiLabRunning(false)'), 1);
    });

    test('external disappearance judged per probe '
        'against the run-start baseline', () {
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      // Baseline presence is any of active / on /
      // transport; the fresh-phase + on-state reads
      // run BEFORE the sample (the sample's seq and
      // transport judge anything landing during
      // them), fresh only for a borrowed Mozilla
      // (proxy-core death moves only the phase).
      // Round 8: no borrowedExternal gate — the
      // judge runs even when nothing was borrowed
      // (appearance), snapshots + on-state read
      // per probe regardless of baseline.
      expect(perProbe, isNot(contains('borrowedExternal')));
      expect(
        perProbe,
        contains(
          'final mozillaBaselineState = '
          "_labExternalStatesAtRunStart['mozilla']; "
          'if (_labExternalOnAtRunStart || '
          '(mozillaBaselineState != null && '
          "!mozillaBaselineState.startsWith('off/') && "
          "mozillaBaselineState != 'unknown')) { "
          'final fresh = labFreshExternalStatus; '
          'if (fresh != null) { try { '
          'externalUnreadable = !await fresh(); '
          '} catch (_) { externalUnreadable = true; '
          '} } } '
          'externalOnNow = await _labExternalOn(); '
          'if (externalOnNow == null) '
          'externalUnreadable = true; '
          'final externalOnIdentityNow = '
          'await _labExternalOnIdentityNow(); '
          'if (externalOnIdentityNow == null) { '
          'externalUnreadable = true; } '
          'final engineSnapshotsNow = '
          'await XrayPlatform.labEngineSnapshots(); '
          'if (engineSnapshotsNow == null) '
          'externalUnreadable = true; '
          'final sample = await _labStateSample();',
        ),
      );
      // Gone or unreadable cancels honestly, after
      // the sequence leg, only when something was
      // borrowed. Dropping any leg (transport =
      // process-kill, on = Mozilla stop, active =
      // phase/connected death, unreadable =
      // fail-closed) breaks the chain.
      expect(
        perProbe,
        contains(
          'if (_dpiLabRunning && '
          '_labNativeStopAdvanced(sample)) { '
          '_cancelDpiLabRunForConnect('
          'stopOrigin: true); return; } '
          'if (!_dpiLabRunning || '
          '_dpiLabCancelRequested) { return; } '
          'final engineAppeared = '
          'engineSnapshotsNow?.entries.any( (e) => '
          'e.value.present && '
          '!_labEngineBaseline.containsKey(e.key), ) ?? '
          'false; '
          'final externalStatesNow = '
          'labExternalEngineStates?.call() ?? '
          'const <String, String>{}; '
          'final externalStatesChanged = '
          '_labExternalStatesChanged( '
          '_labExternalStatesAtRunStart, '
          'externalStatesNow, ); '
          'final externalActiveNow = '
          'labExternalEngineActive?.call() ?? false; '
          'final snapshotPresentNow = '
          'engineSnapshotsNow?.values.any('
          '(s) => s.present) ?? false; '
          'final foreignTransportNow = '
          '_labForeignTransport(sample, externalOnNow, '
          'externalActiveNow) && !snapshotPresentNow; '
          'final foreignAppeared = foreignTransportNow '
          '&& !_labForeignTransportAtRunStart; '
          'final transportIdentityChanged = '
          'sample.vpnTransportIdentity != '
          '_labTransportIdentityAtRunStart || '
          "sample.vpnTransportIdentity == 'unreadable'; "
          'final externalOnIdentityChanged = '
          'externalOnIdentityNow != null && '
          'externalOnIdentityNow != '
          '_labExternalOnIdentityAtRunStart; '
          'final foreignSwapped = '
          'foreignTransportNow && '
          'transportIdentityChanged; '
          'final externalChanged = externalUnreadable || '
          'engineAppeared || externalStatesChanged || '
          'externalOnIdentityChanged || '
          'transportIdentityChanged || '
          'foreignAppeared || '
          'sample.vpnTransportUp != '
          '_labVpnTransportAtRunStart || '
          'sample.running != _labRunningAtRunStart || '
          'sample.bridgeRunning != '
          '_labBridgeRunningAtRunStart || '
          'sample.paused != _labPausedAtRunStart || '
          'sample.sinceMs != _labSinceMsAtRunStart || '
          'externalOnNow != _labExternalOnAtRunStart || '
          'externalActiveNow != '
          '_labExternalActiveAtRunStart || '
          '(labExternalConnectInFlight?.call() ?? false) || '
          'sample.killSwitchHeld != '
          '_labKillSwitchHeldAtRunStart || '
          '_labEngineBaseline.entries.any( (e) => '
          '_labEngineGone(e.key, e.value, '
          'engineSnapshotsNow?[e.key]), ); '
          'if (externalChanged) {',
        ),
      );
      expect(
        perProbe,
        contains(
          '_cancelDpiLabRunForConnect('
          'stopOrigin: true); } }',
        ),
      );
      // Baseline fields: declaration + reset +
      // baseline assignment + the per-probe reads,
      // exact — a second writer or a dropped reset
      // breaks a count.
      expect(_count(flat, '_labExternalActiveAtRunStart'), 4);
      expect(_count(flat, '_labExternalOnAtRunStart'), 5);
      expect(_count(flat, '_labVpnTransportAtRunStart'), 4);
      expect(_count(flat, '_labKillSwitchHeldAtRunStart'), 4);
      // Transport evidence: fresh native read in the
      // xrayState base map (every merge branch
      // carries it), parsed in Dart.
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          '"vpnTransportUp" to '
          'ConnectWidget.vpnTransportUp(this),',
        ),
      );
      final platform = _flat(_src('lib/xray/xray_platform.dart'));
      expect(
        platform,
        contains(
          "vpnTransportUp: m['vpnTransportUp'] as "
          'bool? ?? false,',
        ),
      );
    });

    test('census: Dart invoke*Method concat/'
        'interpolation first argument', () {
      // invokeListMethod('set'+'On', …) reused the
      // existing channel with no 'setOn' literal and
      // no invokeMethod token. Every invoke*Method
      // spelling is now exact, and no first argument
      // is a string concatenation or interpolation.
      final dartTree = _tree('lib', '.dart');
      // PIN UPDATED by build 2192: +2 invokeMapMethod
      // for the new xraySocksPathFetch /
      // xrayLiveSocksFetch wrappers in
      // xray_platform.dart (167->169 total,
      // 48->50 map; invokeMethod unchanged).
      expect(_treeRegexCount(dartTree, r'\binvoke\w*Method\b'), 169);
      expect(_treeRegexCount(dartTree, r'\binvokeMethod\b'), 116);
      expect(_treeRegexCount(dartTree, r'\binvokeListMethod\b'), 3);
      expect(_treeCount(dartTree, "'xraySocksPathFetch'"), 1);
      expect(_treeFilesWith(dartTree, "'xraySocksPathFetch'"), [
        'lib/xray/xray_platform.dart',
      ]);
      expect(_treeCount(dartTree, "'xrayLiveSocksFetch'"), 1);
      expect(_treeFilesWith(dartTree, "'xrayLiveSocksFetch'"), [
        'lib/xray/xray_platform.dart',
      ]);
      expect(_treeRegexFiles(dartTree, r'\binvokeListMethod\b'), [
        'lib/core/android_core.dart',
        'lib/warp_country/warp_country.dart',
      ]);
      expect(_treeRegexCount(dartTree, r'\binvokeMapMethod\b'), 50);
      expect(_treeRegexCount(dartTree, r'\binvokeSetMethod\b'), 0);
      expect(
        _treeRegexCount(
          dartTree,
          r"""invoke\w*Method[^;]{0,80}?\(\s*'[^']*'\s*\+""",
        ),
        0,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'''invoke\w*Method[^;]{0,80}?\(\s*"[^"]*"\s*\+''',
        ),
        0,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r"""invoke\w*Method[^;]{0,80}?\(\s*'[^']*\$\{""",
        ),
        0,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'''invoke\w*Method[^;]{0,80}?\(\s*"[^"]*\$\{''',
        ),
        0,
      );
    });

    test('census: reflection shapes + plugin-src '
        'scope', () {
      // Class.forName("…Core"+"Service") + Intent +
      // putExtras(Bundle().apply{ putBoolean(split
      // DART_START, true) }) + getMethod("start"+
      // "Service").invoke broke no round-5 count, and
      // the shipped plugin-dex sources sat outside
      // the census root. Reflection verbs are exact
      // over native + plugin-src; the plugin tree
      // carries no start entry at all (its one
      // Class.forName is go.Seq, its start*Service
      // is libbox's startOrReloadService).
      final native = _nativeTree();
      final plugin = {
        ..._treeExts('android/lantern-plugin-src', ['.kt', '.java']),
        ..._treeExts('android/libbox-plugin-src', ['.kt', '.java']),
      };
      expect(plugin.keys.toList()..sort(), [
        'android/lantern-plugin-src/com/ralysnd/ember/'
            'lanternplugin/LanternEngine.java',
        'android/libbox-plugin-src/com/ralysnd/ember/'
            'bridgeplugin/BridgeCore.kt',
        'android/libbox-plugin-src/com/ralysnd/ember/'
            'bridgeplugin/BridgeEngine.kt',
        'android/libbox-plugin-src/com/ralysnd/ember/'
            'bridgeplugin/BridgePlatformInterface.kt',
      ]);
      expect(_treeRegexCount(native, r'\bClass\.forName\s*\('), 0);
      expect(_treeRegexCount(native, r'\bforName\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bClass\.forName\s*\('), 1);
      expect(
        plugin['android/libbox-plugin-src/com/ralysnd/ember/'
            'bridgeplugin/BridgeEngine.kt'],
        contains('Class.forName("go.Seq"'),
      );
      expect(_treeRegexCount(native, r'\bgetMethod\s*\('), 7);
      expect(_treeRegexFiles(native, r'\bgetMethod\s*\('), [
        '${ember}AetherCore.kt',
        '${ember}BridgeVpnService.kt',
        '${ember}EmberWarpCore.kt',
        '${ember}LanternVpnService.kt',
        '${ember}SenpaiCore.kt',
        '${ember}SubprocessCore.kt',
      ]);
      expect(_treeRegexCount(plugin, r'\bgetMethod\s*\('), 0);
      expect(_treeRegexCount(native, r'\bgetDeclaredMethod\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bgetDeclaredMethod\s*\('), 0);
      expect(_treeRegexCount(native, r'\bgetDeclaredField\s*\('), 0);
      expect(_treeRegexCount(native, r'\.invoke\s*\('), 10);
      expect(_treeRegexCount(plugin, r'\.invoke\s*\('), 0);
      expect(_treeRegexCount(native, r'\bbind\w*Service\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bbind\w*Service\s*\('), 0);
      expect(_treeRegexCount(native, r'\bputExtras\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bputExtras\s*\('), 0);
      // putBoolean exists only as SharedPreferences
      // writes (6, three files) — a Bundle
      // putBoolean for a forged extra breaks it.
      expect(_treeRegexCount(native, r'\bputBoolean\s*\('), 6);
      expect(_treeRegexFiles(native, r'\bputBoolean\s*\('), [
        '${ember}BootReceiver.kt',
        '${ember}CoreService.kt',
        '${ember}MainActivity.kt',
      ]);
      expect(_treeRegexCount(plugin, r'\bputBoolean\s*\('), 0);
      expect(_treeRegexCount(native, r'\bBundle\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bBundle\s*\('), 0);
      expect(_treeRegexCount(native, r'\bloadClass\s*\('), 8);
      expect(_treeRegexCount(plugin, r'\bloadClass\s*\('), 0);
      expect(_treeRegexCount(native, r'\bgetConstructor\s*\('), 2);
      expect(_treeRegexCount(plugin, r'\bgetConstructor\s*\('), 0);
      expect(_treeRegexCount(native, r'\bnewInstance\s*\('), 2);
      expect(_treeRegexCount(plugin, r'\bnewInstance\s*\('), 0);
      expect(_treeRegexCount(native, r'\bsetAccessible\s*\('), 0);
      // Plugin-src start entries: none. The only
      // start*Service spelling is libbox's own
      // startOrReloadService (2, BridgeCore).
      expect(_treeRegexCount(plugin, r'\bstartService\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bstartForegroundService\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bstartOrReloadService\s*\('), 2);
      expect(_treeRegexCount(plugin, r'\bComponentName\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bputExtra\s*\('), 0);
      expect(_treeRegexCount(plugin, r'PendingIntent\.get\w+\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\baddAction\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bturnOn\s*\('), 0);
      expect(_treeRegexCount(plugin, r'\bIntent\s*\('), 0);
    });

    test('census: receiver/activity-alias/provider '
        'exported exact; AAR manifests in tree', () {
      final main = _src('android/app/src/main/AndroidManifest.xml');
      List<(String, String)> blocks(String tag) {
        // Opening-tag scan: a self-closing block must
        // not swallow the next sibling's close tag.
        final out = <(String, String)>[];
        var at = 0;
        while (true) {
          final start = main.indexOf('<$tag', at);
          if (start < 0) break;
          final next = main[start + tag.length + 1];
          if (next.trim().isNotEmpty && next != '>') {
            at = start + tag.length + 1;
            continue;
          }
          final openEnd = main.indexOf('>', start);
          final selfClosing = main[openEnd - 1] == '/';
          final end = selfClosing
              ? openEnd + 1
              : main.indexOf('</$tag>', openEnd) + tag.length + 3;
          final block = main.substring(start, end);
          out.add((
            RegExp(r'android:name="([^"]+)"').firstMatch(block)!.group(1)!,
            RegExp(r'android:exported="([^"]+)"').firstMatch(block)?.group(1) ??
                'absent',
          ));
          at = end;
        }
        return out..sort((a, b) => a.$1.compareTo(b.$1));
      }

      // An added exported receiver / activity-alias /
      // provider (or an exported flip on an existing
      // one) breaks the exact name+exported sets.
      expect(blocks('receiver'), [
        ('.BootReceiver', 'true'),
        ('.ConnectWidget', 'true'),
        (r'.ConnectWidget$Toggle', 'false'),
      ]);
      expect(blocks('activity-alias'), [
        ('.IconCamo', 'true'),
        ('.IconDefault', 'true'),
      ]);
      expect(
        RegExp(r'android:targetActivity="([^"]+)"')
            .allMatches(main)
            .map((m) => m.group(1))
            .toList(),
        ['.MainActivity', '.MainActivity'],
      );
      expect(blocks('provider'), [
        ('androidx.core.content.FileProvider', 'false'),
      ]);
      expect(blocks('activity'), [('.MainActivity', 'true')]);
      // Debug/profile declare no component at all.
      for (final path in [
        'android/app/src/debug/AndroidManifest.xml',
        'android/app/src/profile/AndroidManifest.xml',
      ]) {
        final m = _src(path);
        for (final tag in [
          '<receiver',
          '<activity-alias',
          '<provider',
          '<activity',
          '<service',
          'android:exported',
        ]) {
          expect(m, isNot(contains(tag)), reason: '$path $tag');
        }
      }
      // AAR merged manifests: what exists in the tree
      // is pinned — the exact libs/*.aar set, each
      // one's AndroidManifest.xml component-free
      // (uses-sdk only, package exact), and the exact
      // implementation coordinates whose manifests
      // merge from outside the tree (Maven /
      // wgtunnel backend declares its own VpnService
      // + companion from its artifact manifest — see
      // the manifest comment; that content is a
      // stated limit, its coordinate is pinned here).
      final aars = [
        for (final e in Directory('android/app/libs').listSync())
          if (e is File && e.path.endsWith('.aar')) e.path,
      ]..sort();
      expect(aars, [
        'android/app/libs/core.aar',
        'android/app/libs/libbox.aar',
        'android/app/libs/psiphon.aar',
        'android/app/libs/urnetwork.aar',
      ]);
      const packages = {
        'android/app/libs/core.aar': 'go.mobile.gojni',
        'android/app/libs/libbox.aar': 'go.libbox.gojni',
        'android/app/libs/psiphon.aar': 'ca.psiphon',
        'android/app/libs/urnetwork.aar': 'go.sdk.gojni',
      };
      for (final aar in aars) {
        final manifest = _aarManifest(aar);
        expect(manifest, contains('package="${packages[aar]}"'), reason: aar);
        for (final tag in [
          '<service',
          '<receiver',
          '<activity',
          '<provider',
          '<application',
        ]) {
          expect(manifest, isNot(contains(tag)), reason: '$aar $tag');
        }
      }
      final gradle = _src('android/app/build.gradle.kts');
      final impl = [
        for (final line in gradle.split('\n'))
          if (line.trim().startsWith('implementation(')) line.trim(),
      ];
      expect(impl, [
        'implementation(files("libs/core.aar"))',
        'implementation(files("libs/psiphon.aar"))',
        'implementation(files("libs/urnetwork.aar"))',
        'implementation(files("libs/wf.jar"))',
        'implementation("androidx.core:core-ktx:1.13.1")',
        'implementation("com.squareup.okhttp3:okhttp:4.12.0")',
        'implementation("com.google.code.gson:gson:2.10.1")',
        'implementation("com.wgtunnel:backend:1.10.1")',
        'implementation("com.wgtunnel:backend-android-jni:1.10.1")',
        'implementation("com.wgtunnel:parser:1.10.1")',
        'implementation('
            '"org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")',
        'implementation("co.touchlab:kermit:2.2.0")',
      ]);
    });
  });

  group('2191 R2191-1/R2191-3 round 7 — per-engine '
      'snapshot judge, foreign transport, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));
    const ember = 'android/app/src/main/kotlin/com/ralysnd/ember/';

    test('borrowed engines baselined by identity and '
        'judged per probe by snapshot age/liveness', () {
      // Thresholds + stale/gone judges whole: 1.5x
      // the republish cadence (30 s P/L/UR, 10 s
      // Bridge), negative age unproven, gone =
      // missing / absent / replaced / process-dead /
      // stale. Dropping any leg breaks a chain.
      expect(
        flat,
        contains(
          'static const _labSnapshotAgeLimitMs = '
          '<String, int>{ '
          "'psiphon': 45000, 'lantern': 45000, "
          "'ur': 45000, 'bridge': 20000, "
          "'openvpn': 45000, };",
        ),
      );
      expect(
        flat,
        contains(
          'bool _labSnapshotStale(String engine, '
          'LabEngineSnapshot snap) => snap.ageMs < 0 || '
          'snap.ageMs > '
          '(_labSnapshotAgeLimitMs[engine] ?? 45000);',
        ),
      );
      expect(
        flat,
        contains(
          'bool _labEngineGone( String engine, '
          'LabEngineSnapshot baseline, '
          'LabEngineSnapshot? now, ) => now == null || '
          '!now.present || '
          'now.sinceMs != baseline.sinceMs || '
          'now.connected != baseline.connected || '
          'now.killSwitchHeld != '
          'baseline.killSwitchHeld || '
          'now.connectGen != baseline.connectGen || '
          '!now.processAlive || '
          '_labSnapshotStale(engine, now);',
        ),
      );
      expect(_count(flat, '_labEngineGone('), 2);
      expect(_count(flat, '_labSnapshotStale('), 3);
      // PIN UPDATED by build 2192: 11->7, then
      // adversarial 7->6 — the borrow/restore/
      // pre/post-dial baseline reads are gone with
      // the borrow, and begin's baseline exemption
      // is gone with the simplified foreign leg;
      // what remains is declaration + per-probe
      // appearance/gone judges + run-start
      // clear/baseline + finally clear = 6. The
      // sweep baseline itself is unchanged.
      expect(_count(flat, '_labEngineBaseline'), 6);
      // Native helper whole shape: presence from
      // running/connected (Bridge running/ready),
      // sinceMs identity, native-clock age (-1 =
      // never published), own-process liveness, all
      // four engines from their published snapshots.
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          'private fun labEngineSnapshots( '
          'context: android.content.Context, ): '
          'Map<String, Map<String, Any>> { '
          'val nowMs = System.currentTimeMillis() '
          'val alive = try { '
          'context.getSystemService('
          'ActivityManager::class.java) '
          '?.runningAppProcesses '
          '?.map { it.processName } ?.toSet() '
          '?: emptySet() } catch (_: Exception) { '
          'emptySet() }',
        ),
      );
      expect(
        main,
        contains(
          '"present" to (state["running"] == true || '
          'state[readyKey] == true || '
          'state["killSwitchHeld"] == true), '
          '"connected" to (state[readyKey] == true), '
          '"killSwitchHeld" to '
          '(state["killSwitchHeld"] == true), '
          '"connectGen" to '
          '((state["connectGen"] as? Number)?.toLong() '
          '?: 0L), '
          '"sinceMs" to ((state["sinceMs"] as? '
          'Number)?.toLong() ?: 0L), '
          '"ageMs" to if (publishedAtMs > 0L) '
          'nowMs - publishedAtMs else -1L, '
          '"processAlive" to alive.contains('
          'context.packageName + process),',
        ),
      );
      for (final leg in [
        '"psiphon" to snap( ":psiphon", '
            'PsiphonVpnService.publishedState(context), '
            '"connected", )',
        '"lantern" to snap( ":lantern", '
            'LanternStateStore.publishedState(context), '
            '"connected", )',
        '"ur" to snap( ":urnetwork", '
            'UrStateStore.publishedState(context), '
            '"connected", )',
        '"bridge" to snap( ":bridge", '
            'BridgeVpnService.publishedState(context), '
            '"ready", )',
      ]) {
        expect(main, contains(leg), reason: leg);
      }
      expect(_count(main, 'labEngineSnapshots'), 3);
      // publishedAtMs carried through every parse
      // (defaults 0, stale branch keeps the age,
      // live map carries it) — Lantern/UR dropped
      // it and Bridge dropped sinceMs too.
      for (final name in ['LanternVpnService.kt', 'UrVpnService.kt']) {
        final src = kt(name);
        expect(
          src,
          contains(
            'return defaults + '
            '("publishedAtMs" to publishedAtMs)',
          ),
          reason: name,
        );
        expect(_count(src, '"publishedAtMs" to'), 3, reason: name);
      }
      final bridge = kt('BridgeVpnService.kt');
      expect(_count(bridge, '"publishedAtMs" to'), 2);
      expect(_count(bridge, '"sinceMs" to'), 2);
      // Bridge republish heartbeat: 10 s while
      // running or held, armed by publish, loop
      // stops itself when neither — without it a
      // live Bridge snapshot ages like a dead one.
      expect(bridge, contains('private const val REPUBLISH_MS = 10_000L'));
      expect(
        bridge,
        contains(
          'if (!running && !killSwitchHeld) { '
          'republishArmed = false return } '
          'publishState() '
          'republishHandler.postDelayed(this, '
          'REPUBLISH_MS)',
        ),
      );
      expect(bridge, contains('if (running || killSwitchHeld) armRepublish()'));
      // Dart parse: all four engines required, any
      // failure/missing leg is null (unproven).
      final platform = _flat(_src('lib/xray/xray_platform.dart'));
      expect(
        platform,
        contains(
          "for (final engine in const [ "
          "'psiphon', 'lantern', 'ur', 'bridge', "
          "'openvpn', ]) { "
          'final raw = m[engine]; '
          'if (raw is! Map) return null;',
        ),
      );
      expect(
        platform,
        contains(
          "present: raw['present'] == true, "
          "sinceMs: (raw['sinceMs'] as num?)?.toInt() "
          '?? 0, '
          "ageMs: (raw['ageMs'] as num?)?.toInt() "
          '?? -1, '
          "processAlive: raw['processAlive'] == true, "
          "connected: raw['connected'] == true, "
          "killSwitchHeld: "
          "raw['killSwitchHeld'] == true, "
          "connectGen: "
          "(raw['connectGen'] as num?)?.toInt() ?? 0,",
        ),
      );
    });

    test('PIN REPLACED by build 2192 — foreign '
        'transport refused at begin; sweep '
        'appearance/baseline judges unchanged', () {
      // Ownership whole (sweep judges): Xray
      // running/held, Bridge claim, Mozilla on, any
      // external active — what remains with
      // transport up is foreign.
      expect(
        flat,
        contains(
          'bool _labForeignTransport( XrayState sample, '
          'bool? externalOn, bool externalActive, ) => '
          'sample.vpnTransportUp && !sample.running && '
          '!sample.killSwitchHeld && '
          '!sample.bridgeRunning && '
          'externalOn == false && !externalActive;',
        ),
      );
      // Definition + per-probe appearance +
      // run-start foreign baseline = 3. The begin /
      // post-borrow / restore / pre-dial / post-dial
      // veto call sites are gone with the borrow;
      // begin's refusal is the inline leg below.
      expect(_count(flat, '_labForeignTransport('), 3);
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      // Begin: transport up with no Ember owner
      // refuses BEFORE the phase opens, refused
      // flag set (candidates unverified), journal
      // names the foreign tunnel — throwaway
      // probes would egress through it and grade
      // the wrong network. PIN UPDATED by build
      // 2192 adversarial: the leg is simplified —
      // ANY transport not owned by an Ember Xray
      // (running) / Bridge claim refuses; an
      // external engine or a baselined snapshot
      // does NOT exempt it. Ember's own running/
      // Bridge session is fine (the app is
      // disallowed from its own TUN).
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true; '
          "diagnostics.add( 'dpilab', "
          "'The real check could not run: another "
          "app\\'s VPN ' "
          "'is holding the tunnel, so the "
          "candidates stay ' "
          "'unverified.', ok: false, ); "
          'return false; }',
        ),
      );
      _before(begin, 'sample.vpnTransportUp', '_labRealPhaseOpen = true;');
      // No post-borrow/restore/pre/post-dial foreign
      // veto remains anywhere in the phase surface.
      // PIN UPDATED by build 2192 adversarial:
      // end still takes no sample and judges no
      // transport; the check re-judges foreign at
      // its head per candidate with the same
      // simplified leg (exact chain, sample once),
      // and neither begin nor check consults an
      // external/baseline exemption.
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      for (final region in [end, check]) {
        expect(region, isNot(contains('_labForeignTransport(')));
        expect(region, isNot(contains('labExternalEngineActive')));
        expect(region, isNot(contains('_labEngineBaseline')));
      }
      expect(begin, isNot(contains('labExternalEngineActive')));
      expect(begin, isNot(contains('_labEngineBaseline')));
      expect(end, isNot(contains('vpnTransportUp')));
      expect(end, isNot(contains('_labStateSample()')));
      // PIN UPDATED 2192 (adversarial r5): head +
      // post-fetch samples.
      expect(_count(check, '_labStateSample()'), 2);
      expect(
        check,
        contains(
          'final phaseSample = await _labStateSample(); '
          'if (_labSampleFailed(phaseSample) || '
          '(phaseSample.vpnTransportUp && '
          '!phaseSample.running && '
          '!phaseSample.bridgeRunning)) { ',
        ),
      );
      expect(begin, isNot(contains('foreignAfterBorrow')));
      expect(flat, isNot(contains('your session was not reconnected')));
    });

    test('census: Dart channel-name indirection', () {
      // final m = 'set' + 'On'; invokeMethod(m, …),
      // invokeMethod('set$o', …), Function.apply on
      // the channel tear-off, a fromCharCodes-built
      // name and binaryMessenger.send with a
      // hand-encoded call all carried no censused
      // token. Every invoke*Method first argument
      // is a plain string literal (exact total),
      // and the indirection verbs are exact/absent.
      final dartTree = _tree('lib', '.dart');
      // PIN UPDATED by build 2192: 167->169 with the
      // xraySocksPathFetch / xrayLiveSocksFetch
      // wrappers; both first arguments are plain
      // literals like every other entry.
      expect(_treeRegexCount(dartTree, r'\binvoke\w*Method\b'), 169);
      expect(
        _treeRegexCount(
          dartTree,
          r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*['"]""",
        ),
        169,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*[A-Za-z_$]',
        ),
        0,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r"""invoke\w*Method[^;]{0,80}?\(\s*'[^']*\$[A-Za-z_]""",
        ),
        0,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'''invoke\w*Method[^;]{0,80}?\(\s*"[^"]*\$[A-Za-z_]''',
        ),
        0,
      );
      expect(_treeRegexCount(dartTree, r'\bFunction\.apply\b'), 0);
      expect(_treeRegexCount(dartTree, r'\bbinaryMessenger\b'), 0);
      expect(_treeRegexCount(dartTree, r'\bBinaryMessenger\b'), 0);
      // fromCharCodes: the seven legitimate decoders,
      // exact count + files — a channel name built
      // this way breaks both.
      expect(_treeRegexCount(dartTree, r'\bString\.fromCharCodes\s*\('), 7);
      expect(_treeRegexFiles(dartTree, r'\bString\.fromCharCodes\s*\('), [
        'lib/net/geo_country.dart',
        'lib/ui/ember/profile_country.dart',
        'lib/xray/delta_update.dart',
        'lib/xray/diagnostics.dart',
        'lib/xray/exit_info.dart',
        'lib/xray/provider_dns.dart',
      ]);
      expect(_treeRegexCount(dartTree, r'\bString\.fromCharCode\s*\('), 8);
      expect(_treeRegexFiles(dartTree, r'\bString\.fromCharCode\s*\('), [
        'lib/cloudflare/panel_config_fetch.dart',
        'lib/ui/signin_dialog.dart',
        'lib/ui/widgets.dart',
        'lib/xray/anti_filter.dart',
        'lib/xray/xray_models.dart',
      ]);
    });

    test('census: native plural / MethodHandles '
        'reflection', () {
      // getDeclaredMethods()/getMethods()/
      // declaredMethods + MethodHandles.lookup()
      // .findVirtual(…).invokeExact(…) broke no
      // round-6 count (getMethod/.invoke/forName
      // all absent from that shape).
      final native = _nativeTree();
      final plugin = {
        ..._treeExts('android/lantern-plugin-src', ['.kt', '.java']),
        ..._treeExts('android/libbox-plugin-src', ['.kt', '.java']),
      };
      for (final pattern in [
        r'\bgetDeclaredMethods\s*\(',
        r'\bgetMethods\s*\(',
        r'\bdeclaredMethods\b',
        r'\bMethodHandles\b',
        r'\binvokeExact\s*\(',
        r'\bfindVirtual\s*\(',
        r'\bfindStatic\s*\(',
        r'\bgetDeclaredFields\s*\(',
        r'\bdeclaredFields\b',
      ]) {
        expect(_treeRegexCount(native, pattern), 0, reason: pattern);
        expect(_treeRegexCount(plugin, pattern), 0, reason: pattern);
      }
      // The .methods property: three arena data
      // fields, exact — javaClass.methods breaks it.
      expect(_treeRegexCount(native, r'\.methods\b'), 3);
      expect(_treeRegexFiles(native, r'\.methods\b'), [
        '${ember}arena/GatewayEngine.kt',
        '${ember}arena/GatewayModel.kt',
      ]);
      expect(_treeRegexCount(plugin, r'\.methods\b'), 0);
    });

    test('census: gradle configurations, source '
        'sets, settings includes, AAR scope', () {
      // Only implementation( lines were exact: a
      // runtimeOnly/api AAR, a sourceSets srcDir, or
      // a settings include(":evil") merged a
      // component/start entry outside every pin, and
      // the AAR census read android/app/libs only.
      final gradleFiles = <String>[];
      for (final e in Directory('android').listSync(recursive: true)) {
        final path = e.path.replaceAll('\\', '/');
        if (path.contains('/build/') || path.contains('/.gradle/')) {
          continue;
        }
        if (e is File &&
            (path.endsWith('.gradle.kts') || path.endsWith('.gradle'))) {
          gradleFiles.add(path);
        }
      }
      gradleFiles.sort();
      expect(gradleFiles, [
        'android/app/build.gradle.kts',
        'android/build.gradle.kts',
        'android/settings.gradle.kts',
      ]);
      for (final path in gradleFiles) {
        final src = _src(path);
        for (final pattern in [
          r'\bruntimeOnly\s*\(',
          r'\bapi\s*\(',
          r'\bcompileOnly\s*\(',
          r'\bkapt\s*\(',
          r'\bksp\s*\(',
          r'\bsourceSets\b',
          r'\bsrcDirs?\b',
          r'\bflatDir\b',
        ]) {
          expect(
            RegExp(pattern, multiLine: true).allMatches(src).length,
            0,
            reason: '$path $pattern',
          );
        }
      }
      // Settings: exactly the app module + the
      // Flutter tools included build.
      final settings = _src('android/settings.gradle.kts');
      expect(
        [
          for (final line in settings.split('\n'))
            if (line.trim().startsWith('include(')) line.trim(),
        ],
        ['include(":app")'],
      );
      expect(
        [
          for (final line in settings.split('\n'))
            if (line.trim().startsWith('includeBuild(')) line.trim(),
        ],
        [r'includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")'],
      );
      // Every dependency-configuration line in the
      // app gradle, exact (implementation pinned in
      // round 6; testImplementation joins it).
      final gradle = _src('android/app/build.gradle.kts');
      expect(
        [
          for (final line in gradle.split('\n'))
            if (line.trim().startsWith('testImplementation(')) line.trim(),
        ],
        [
          'testImplementation("junit:junit:4.13.2")',
          'testImplementation("org.json:json:20240303")',
        ],
      );
      // AAR/JAR scope: every archive under android/
      // (build outputs excluded), exact — an AAR
      // outside app/libs breaks the set.
      final archives = <String>[];
      for (final e in Directory('android').listSync(recursive: true)) {
        final path = e.path.replaceAll('\\', '/');
        if (path.contains('/build/') || path.contains('/.gradle/')) {
          continue;
        }
        if (e is File && (path.endsWith('.aar') || path.endsWith('.jar'))) {
          archives.add(path);
        }
      }
      archives.sort();
      expect(archives, [
        'android/app/libs/core-sources.jar',
        'android/app/libs/core.aar',
        'android/app/libs/libbox.aar',
        'android/app/libs/psiphon.aar',
        'android/app/libs/urnetwork.aar',
        'android/app/libs/wf.jar',
        'android/gradle/wrapper/gradle-wrapper.jar',
      ]);
    });

    test('census: intent-filters on every '
        'component exact', () {
      // Name+exported were pinned; an intent-filter
      // added to an existing exported component
      // (a new action reaching it from outside)
      // broke no pin. Every component's filters —
      // actions, categories, data — exact whole.
      final main = _src('android/app/src/main/AndroidManifest.xml')
          .replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
      // Round 8: every filter extracted above —
      // a self-closing or otherwise unextracted
      // filter breaks the total.
      expect(RegExp(r'<intent-filter\b').allMatches(main).length, 16);
      expect(RegExp(r'<intent-filter[^>]*/>').allMatches(main).length, 0);
      List<String> components(String tag) {
        final out = <String>[];
        var at = 0;
        while (true) {
          final start = main.indexOf('<$tag', at);
          if (start < 0) break;
          final next = main[start + tag.length + 1];
          if (next.trim().isNotEmpty && next != '>') {
            at = start + tag.length + 1;
            continue;
          }
          final openEnd = main.indexOf('>', start);
          final selfClosing = main[openEnd - 1] == '/';
          final end = selfClosing
              ? openEnd + 1
              : main.indexOf('</$tag>', openEnd) + tag.length + 3;
          final block = main.substring(start, end);
          final name = RegExp(r'android:name="([^"]+)"')
              .firstMatch(block)!
              .group(1)!;
          final exported =
              RegExp(r'android:exported="([^"]+)"')
                  .firstMatch(block)
                  ?.group(1) ??
              'absent';
          // Round 8: attributes ride in the exact
          // string — <intent-filter
          // android:priority="999"> (or a spaced
          // <intent-filter >) was invisible to the
          // plain-tag extraction while merging a
          // new action the same way.
          final filters = [
            for (final m in RegExp(
              r'<intent-filter\b([^>]*)>(.*?)</intent-filter>',
              dotAll: true,
            ).allMatches(block))
              '${m.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim()}|'
                  '${m.group(2)!.replaceAll(RegExp(r'\s+'), ' ').trim()}',
          ];
          out.add('$tag|$name|$exported|${filters.join(';')}');
          at = end;
        }
        return out..sort();
      }

      expect(components('activity'), [
        r'activity|.MainActivity|true||<action android:name="android.intent.action.VIEW" /> <category android:name="android.intent.category.DEFAULT" /> <data android:scheme="content" android:pathPattern=".*\\.ovpn" /> <data android:scheme="content" android:pathPattern=".*\\.OVPN" /> <data android:scheme="content" android:mimeType="*/*" android:pathPattern=".*\\.ovpn" /> <data android:scheme="content" android:mimeType="*/*" android:pathPattern=".*\\.OVPN" /> <data android:scheme="file" android:pathPattern=".*\\.ovpn" /> <data android:scheme="file" android:pathPattern=".*\\.OVPN" /> <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.ovpn" /> <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.OVPN" />;|<action android:name="android.intent.action.VIEW" /> <category android:name="android.intent.category.DEFAULT" /> <data android:scheme="content" android:pathPattern=".*\\.conf" /> <data android:scheme="content" android:pathPattern=".*\\.CONF" /> <data android:scheme="content" android:mimeType="*/*" android:pathPattern=".*\\.conf" /> <data android:scheme="content" android:mimeType="*/*" android:pathPattern=".*\\.CONF" /> <data android:scheme="file" android:pathPattern=".*\\.conf" /> <data android:scheme="file" android:pathPattern=".*\\.CONF" /> <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.conf" /> <data android:scheme="file" android:mimeType="*/*" android:pathPattern=".*\\.CONF" />;|<action android:name="android.intent.action.VIEW" /> <category android:name="android.intent.category.DEFAULT" /> <category android:name="android.intent.category.BROWSABLE" /> <data android:scheme="vless" /> <data android:scheme="vmess" /> <data android:scheme="trojan" /> <data android:scheme="ss" /> <data android:scheme="wireguard" /> <data android:scheme="wg" /> <data android:scheme="ovpn" /> <data android:scheme="openvpn" />;|<action android:name="android.intent.action.SEND" /> <category android:name="android.intent.category.DEFAULT" /> <data android:mimeType="application/x-openvpn-profile" /> <data android:mimeType="application/octet-stream" /> <data android:mimeType="text/plain" />',
      ]);
      expect(components('service'), [
        'service|.BridgeVpnService|false||'
            '<action android:name="android.net.VpnService" />',
        'service|.CoreService|false||'
            '<action android:name="android.net.VpnService" />',
        'service|.LanternVpnService|false||'
            '<action android:name="android.net.VpnService" />',
        'service|.OpenVpnService|false||'
            '<action android:name="android.net.VpnService" />',
        'service|.PsiphonVpnService|false||'
            '<action android:name="android.net.VpnService" />',
        'service|.QuickTile|true||'
            '<action android:name="android.service.'
            'quicksettings.action.QS_TILE" />',
        'service|.UrVpnService|false||'
            '<action android:name="android.net.VpnService" />',
        'service|.XrayVpnService|false||'
            '<action android:name="android.net.VpnService" />',
      ]);
      expect(components('receiver'), [
        'receiver|.BootReceiver|true||'
            '<action android:name="android.intent.'
            'action.BOOT_COMPLETED" />',
        r'receiver|.ConnectWidget$Toggle|false|',
        'receiver|.ConnectWidget|true||'
            '<action android:name="android.appwidget.'
            'action.APPWIDGET_UPDATE" />',
      ]);
      expect(components('activity-alias'), [
        'activity-alias|.IconCamo|true||'
            '<action android:name="android.intent.'
            'action.MAIN" /> '
            '<category android:name="android.intent.'
            'category.LAUNCHER" /> '
            '<category android:name="android.intent.'
            'category.LEANBACK_LAUNCHER" />',
        'activity-alias|.IconDefault|true||'
            '<action android:name="android.intent.'
            'action.MAIN" /> '
            '<category android:name="android.intent.'
            'category.LAUNCHER" /> '
            '<category android:name="android.intent.'
            'category.LEANBACK_LAUNCHER" />',
      ]);
      expect(components('provider'), [
        'provider|androidx.core.content.FileProvider|false|',
      ]);
    });
  });

  group('2191 R2191-1/R2191-3 round 8 — holds, '
      'reconnect/appearance, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('holds present + republished; reconnect '
        'generation in every publisher', () {
      // Psiphon/Lantern/UR arm only while running
      // up to round 7: a baselined hold would
      // age-stale at 45 s. All four now republish
      // running-or-held (Bridge shape), bump
      // connectGen on connected/ready transitions
      // at publish, and carry it through parse
      // defaults + live map; a stale hold demotes
      // (claimsLive includes held).
      for (final name in [
        'PsiphonVpnService.kt',
        'LanternVpnService.kt',
        'UrVpnService.kt',
        'BridgeVpnService.kt',
      ]) {
        final src = kt(name);
        expect(src, contains('if (!running && !killSwitchHeld)'), reason: name);
        expect(
          src,
          contains('if (running || killSwitchHeld) armRepublish()'),
          reason: name,
        );
        expect(_count(src, '.put("connectGen", connectGen)'), 1, reason: name);
        expect(_count(src, '"connectGen" to'), 2, reason: name);
        expect(src, contains('connectGen++'), reason: name);
      }
      for (final name in [
        'PsiphonVpnService.kt',
        'LanternVpnService.kt',
        'UrVpnService.kt',
      ]) {
        expect(
          kt(name),
          contains(
            'if (connected != lastPublishedConnected) { '
            'connectGen++ '
            'lastPublishedConnected = connected }',
          ),
          reason: name,
        );
        expect(
          kt(name),
          contains('json.optBoolean("killSwitchHeld", false)'),
          reason: name,
        );
      }
      expect(
        kt('BridgeVpnService.kt'),
        contains(
          'if (ready != lastPublishedReady) { '
          'connectGen++ lastPublishedReady = ready }',
        ),
      );
      // Snapshot identity compare whole (run-start
      // stability) + appearance journal named.
      expect(
        flat,
        contains(
          'bool _labSnapshotsChanged( '
          'Map<String, LabEngineSnapshot> before, '
          'Map<String, LabEngineSnapshot> after, ) => '
          'after.entries.any((e) { final b = before[e.key]; '
          'return b == null || '
          'b.present != e.value.present || '
          'b.sinceMs != e.value.sinceMs || '
          'b.connected != e.value.connected || '
          'b.killSwitchHeld != e.value.killSwitchHeld || '
          'b.connectGen != e.value.connectGen; });',
        ),
      );
      expect(_count(flat, '_labSnapshotsChanged('), 2);
      expect(
        flat,
        contains(
          "'DPI Lab run cancelled: another engine ' "
          "'connected while the run was '",
        ),
      );
    });

    test('PIN REPLACED by build 2192 — holds '
        'judged per probe/baseline; phase never '
        'drops or reuses a hold', () {
      // The snapshot-present veto helper is deleted
      // with the borrow/restore/pre/post-dial
      // vetoes it fed; snapshot presence/holds are
      // judged by the sweep baseline + per-probe
      // legs below, which are unchanged.
      expect(_count(flat, '_labSnapshotEnginePresent()'), 0);
      // Hold flips cancel: the sample hold against
      // its run-start baseline in the per-probe
      // externalChanged test, the snapshot hold in
      // both snapshot judges (gone + changed).
      expect(
        flat,
        contains(
          'sample.killSwitchHeld != '
          '_labKillSwitchHeldAtRunStart ||',
        ),
      );
      expect(
        flat,
        contains(
          'now.killSwitchHeld != '
          'baseline.killSwitchHeld ||',
        ),
      );
      expect(
        flat,
        contains(
          'b.killSwitchHeld != '
          'e.value.killSwitchHeld ||',
        ),
      );
      expect(
        flat,
        contains(
          '_labKillSwitchHeldAtRunStart = '
          'atStart.killSwitchHeld;',
        ),
      );
      // Foreign ownership still excludes a held
      // Xray session (a hold is Ember's, never
      // another app's VPN).
      expect(
        flat,
        contains(
          'sample.vpnTransportUp && !sample.running && '
          '!sample.killSwitchHeld && '
          '!sample.bridgeRunning &&',
        ),
      );
      // Begin: a transport-up session that is not
      // running and has no Bridge claim refuses
      // before the phase opens. PIN UPDATED by
      // build 2192 adversarial: external/baseline
      // no longer exempt, and killSwitchHeld is
      // absent from the begin/check legs (loop
      // below) — a hold is refused over, never
      // reused or cleared by a brief session,
      // because the phase opens no session at all.
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) { '
          '_labRealPhaseRefused = true; ',
        ),
      );
      _before(begin, 'sample.vpnTransportUp', '_labRealPhaseOpen = true;');
      // The whole phase surface leaves any hold
      // exactly as it found it: no setOn, no
      // disconnect/stop, no connecting stamp.
      final end = _region(
        controller,
        'Future<void> endRealPathPhase()',
        'Future<RealPathOutcome?> realPathCheck(',
      );
      final check = _region(
        controller,
        'Future<RealPathOutcome?> realPathCheck(',
        'Future<List<DpiLabResult>> runDpiLab(',
      );
      for (final region in [begin, end, check]) {
        expect(region, isNot(contains('setOn(')));
        expect(region, isNot(contains('disconnect(')));
        expect(region, isNot(contains('_stopTunnel')));
        expect(region, isNot(contains('connecting = true')));
        expect(region, isNot(contains('connecting = false')));
        expect(region, isNot(contains('killSwitchHeld')));
      }
    });

    test('census: Dart adjacent-literal / escape '
        'channel names', () {
      // invokeMethod('set' 'On', …) has no '+', no
      // interpolation and no 'setOn' token, and
      // 'set\u004fn' / 'set\x4fn' build the name
      // by escape — both passed round 7. Adjacent
      // and escape first arguments are zero in
      // every quote shape, raw first arguments
      // zero, and every first argument is a plain
      // [A-Za-z0-9_] literal (exact total).
      final dartTree = _tree('lib', '.dart');
      for (final pattern in [
        r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*'[^']*'\s*'""",
        r'invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*"[^"]*"\s*"',
        r'''invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*'[^']*'\s*"''',
        r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*"[^"]*"\s*'""",
        r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*'[^']*\\""",
        r'invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*"[^"]*\\',
        r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*r['\"]""",
      ]) {
        expect(_treeRegexCount(dartTree, pattern), 0, reason: pattern);
      }
      expect(
        _treeRegexCount(
          dartTree,
          r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*'[A-Za-z0-9_]+'""",
        ),
        // PIN UPDATED by build 2192: 167->169 (the
        // two new SOCKS-fetch channel wrappers).
        169,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*"[A-Za-z0-9_]+"',
        ),
        0,
      );
    });

    test('census: native constructor reflection', () {
      // getConstructors() / .constructors /
      // declaredConstructors broke no round-7
      // count (singular getConstructor exact at 2
      // in round 6). Plural/property shapes zero
      // over native + plugin-src.
      final native = _nativeTree();
      final plugin = {
        ..._treeExts('android/lantern-plugin-src', ['.kt', '.java']),
        ..._treeExts('android/libbox-plugin-src', ['.kt', '.java']),
      };
      for (final pattern in [
        r'\bgetConstructors\s*\(',
        r'\bgetDeclaredConstructors\s*\(',
        r'\.constructors\b',
        r'\bdeclaredConstructors\b',
        r'\bmemberFunctions\b',
        r'\bmemberProperties\b',
      ]) {
        expect(_treeRegexCount(native, pattern), 0, reason: pattern);
        expect(_treeRegexCount(plugin, pattern), 0, reason: pattern);
      }
    });

    test('census: gradle string-invoke / spaced / '
        'add shapes, spaced settings includes', () {
      // "implementation"("evil:…") (Kotlin
      // string-invoke), implementation ("evil:…")
      // (spaced), add("implementation", …) /
      // dependencies.add("runtimeOnly", …) and
      // settings include (":evil") /
      // includeBuild (…) spaced each merged a
      // dependency/module outside round 7's pins.
      final gradleFiles = [
        'android/app/build.gradle.kts',
        'android/build.gradle.kts',
        'android/settings.gradle.kts',
      ];
      for (final path in gradleFiles) {
        final src = _src(path);
        for (final pattern in [
          r'''^\s*["'][^"'\n]+["']\s*\(''',
          r'\b(implementation|api|runtimeOnly|compileOnly|'
              r'testImplementation|androidTestImplementation|'
              r'debugImplementation|releaseImplementation|'
              r'kapt|ksp|annotationProcessor)\s+\(',
          r'\badd\s*\(',
          r'\.add\s*\(',
          r'\binclude\s+\(',
          r'\bincludeBuild\s+\(',
        ]) {
          expect(
            RegExp(pattern, multiLine: true).allMatches(src).length,
            0,
            reason: '$path $pattern',
          );
        }
      }
      // Settings includes extracted spacing-aware:
      // a spaced include joins the exact list and
      // breaks it (round 7 startsWith missed it).
      final settings = _src('android/settings.gradle.kts');
      expect(
        [
          for (final line in settings.split('\n'))
            if (RegExp(r'^\s*include\s*\(').hasMatch(line)) line.trim(),
        ],
        ['include(":app")'],
      );
      expect(
        [
          for (final line in settings.split('\n'))
            if (RegExp(r'^\s*includeBuild\s*\(').hasMatch(line)) line.trim(),
        ],
        [r'includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")'],
      );
    });
  });

  group('2191 R2191-1/R2191-3 round 9 — transport '
      'appearance, per-engine identity, OpenVPN '
      'snapshot, pre-marker comparators, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('transport appearance + swap judged per '
        'probe, foreign named another app', () {
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      // Appearance (flip either way), foreign-owner
      // appearance with snapshot-present excluded
      // (an OpenVPN hold is Ember's, never foreign),
      // and the swap legs (running/bridge/paused/
      // sinceMs flips) chained into externalChanged.
      expect(
        perProbe,
        contains(
          'final foreignTransportNow = '
          '_labForeignTransport(sample, externalOnNow, '
          'externalActiveNow) && !snapshotPresentNow; '
          'final foreignAppeared = foreignTransportNow '
          '&& !_labForeignTransportAtRunStart; ',
        ),
      );
      for (final leg in [
        'engineAppeared || externalStatesChanged || '
            'externalOnIdentityChanged || '
            'transportIdentityChanged || '
            'foreignAppeared ||',
        'foreignAppeared ||',
        'sample.vpnTransportUp != '
            '_labVpnTransportAtRunStart ||',
        'sample.running != _labRunningAtRunStart ||',
        'sample.bridgeRunning != '
            '_labBridgeRunningAtRunStart ||',
        'sample.paused != _labPausedAtRunStart ||',
        'sample.sinceMs != _labSinceMsAtRunStart ||',
      ]) {
        expect(perProbe, contains(leg), reason: leg);
      }
      // Naming precedence: engine appearance first,
      // foreign appearance named another app, the
      // remainder gone/could-not-read.
      expect(
        perProbe,
        contains(
          'engineAppeared || externalStatesChanged || '
          'externalOnIdentityChanged '
          "? 'DPI Lab run cancelled: another engine '",
        ),
      );
      expect(
        perProbe,
        contains(
          ': foreignAppeared || foreignSwapped '
          "? 'DPI Lab run cancelled: "
          "another app\\'s VPN '",
        ),
      );
      // Baseline fields exact counts (declaration +
      // reset + assignment + per-probe read; foreign
      // also its baseline computation — round 14's
      // caveat gate reads the transport itself, not
      // the foreign baseline, so no caveat read).
      expect(_count(flat, '_labRunningAtRunStart'), 4);
      expect(_count(flat, '_labPausedAtRunStart'), 4);
      expect(_count(flat, '_labSinceMsAtRunStart'), 4);
      expect(_count(flat, '_labForeignTransportAtRunStart'), 4);
    });

    test('per-engine identity beside the OR: Mozilla '
        'session identity, WARP/MASQUE strings', () {
      // Helper whole: any key added/removed/moved.
      expect(
        flat,
        contains(
          'bool _labExternalStatesChanged( '
          'Map<String, String> before, '
          'Map<String, String> after, ) => '
          'before.length != after.length || '
          'before.entries.any('
          '(e) => after[e.key] != e.value);',
        ),
      );
      expect(_count(flat, '_labExternalStatesChanged('), 3);
      // Callback: declaration + pre-marker capture +
      // post-settle capture + per-probe read.
      expect(_count(flat, 'labExternalEngineStates'), 4);
      expect(_count(shellFlat, 'labExternalEngineStates'), 1);
      // Shell wiring whole, in initState.
      final initState = _region(
        shell,
        'void initState() {',
        'void dispose() {',
      );
      expect(
        initState,
        contains(
          "_xray.labExternalEngineStates = () => { 'mozilla': core"
          ".status == null ? 'unknown' : "
          "'\${core.status!.state.phase.name}/' "
          "'\${core.status!.state.since?.millisecondsSinceEpoch}/' "
          "'\${core.status!.proxy?.upstream}/' "
          "'\${core.status!.proxy?.countryCode}/' "
          "'\${core.status!.proxy?.cityName}/' "
          "'\${core.status!.proxy?.transport}/' "
          "'\${core.status!.proxy?.startedAt?.millisecondsSinceEpoch}/' "
          "'\${core.status!.proxy?.sleepingSince?.millisecondsSinceEpoch}/' "
          "'\${core.status!.proxy?.sleepWakeGeneration}/' "
          "'\${core.status!.proxy?.sessionGeneration}/' "
          "'\${core.status!.proxy?.poolSlotGeneration}/' "
          "'\${core.status!.networkChangedAt?.millisecondsSinceEpoch}/' "
          "'\${core.status!.exit?.ipv4}/' "
          "'\${core.status!.exit?.ipv6}/' "
          "'\${core.status!.exit?.countryCode}/' "
          "'\${core.status!.selection}', 'warp': '\${_war"
          "p.state.running}/\${_warp.connected}/' '\${_warp.state.st"
          "age}/\${_warp.state.sinceMs}/' '\${_warp.state.server}/\${"
          "_warp.tunRunning}', 'masque': '\${_masque.state.running}"
          "/\${_masque.connected}/' '\${_masque.state.stage}/\${_masq"
          "ue.state.sinceMs}/' '\${_masque.state.server}/\${_masque."
          "tunRunning}', };",
        ),
      );
      // Baseline map: declaration + reset + finally
      // clear + assignment + per-probe compare +
      // fresh-phase condition (round 10: one
      // mozillaBaselineState capture).
      expect(_count(flat, '_labExternalStatesAtRunStart'), 6);
    });

    test('OpenVPN in the snapshot set: present incl. '
        'held, direct read, connectGen setters', () {
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          '"openvpn" to mapOf( '
          '"present" to (OpenVpnService.running || '
          'OpenVpnService.killSwitchHeld), '
          '"connected" to (OpenVpnService.running && '
          'OpenVpnCore.phase == "connected"), '
          '"killSwitchHeld" to '
          'OpenVpnService.killSwitchHeld, '
          '"connectGen" to OpenVpnService.connectGen, '
          '"sinceMs" to OpenVpnService.startedAtMs, '
          '"ageMs" to 0L, '
          '"processAlive" to true, ),',
        ),
      );
      final ovpn = kt('OpenVpnService.kt');
      // connectGen bumped by every transition setter:
      // phase connected-flip, running, held.
      expect(
        ovpn,
        contains(
          'if ((field == "connected") != '
          '(value == "connected")) { '
          'OpenVpnService.noteLabConnectTransition() } '
          'field = value',
        ),
      );
      expect(_count(ovpn, 'connectGen++'), 3);
      expect(_count(ovpn, 'noteLabConnectTransition'), 2);
      expect(
        ovpn,
        contains(
          'var running = false private set(value) { '
          'if (field != value) { field = value '
          'connectGen++ } }',
        ),
      );
      expect(
        ovpn,
        contains(
          'var killSwitchHeld = false set(value) { '
          'if (field != value) { field = value '
          'connectGen++ } }',
        ),
      );
    });

    test('pre-marker comparators compared '
        'post-settle; landing in window aborts', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // Order whole: states, snapshots, sample, THEN
      // marker, fresh, external capture, first read,
      // settle, atStart — moving any comparator after
      // the marker/fresh window breaks a _before.
      // Round 11: on/identity pair before every
      // other comparator (snapshot, sample, fresh).
      _before(run, 'final onPreRead =', 'final identityPreRead =');
      _before(
        run,
        'final identityPreRead =',
        'final engineSnapshotsBeforeRead =',
      );
      _before(
        run,
        'final engineSnapshotsBeforeRead =',
        'final preMarkerRead =',
      );
      // Round 10: fresh comparator, then states /
      // active / on / identity comparators, THEN
      // the marker — capturing states from the
      // stale cache (before the fresh read) or
      // dropping a comparator breaks an order leg.
      _before(run, 'final preMarkerRead =', 'final freshPreRead =');
      _before(run, 'final freshPreRead =', 'final externalStatesBefore =');
      _before(
        run,
        'final externalStatesBefore =',
        'final externalActiveBefore =',
      );
      _before(
        run,
        'final externalActiveBefore =',
        'await AndroidCore.setDpiLabRunning(true);',
      );
      _before(
        run,
        'await AndroidCore.setDpiLabRunning(true);',
        'final freshBeforeRead =',
      );
      _before(run, 'final freshBeforeRead =', 'final externalBefore =');
      _before(run, 'final externalBefore =', 'final firstReadRead =');
      // Abort legs judge the comparators.
      for (final leg in [
        '!preMarkerRead.ok ||',
        '_labSampleFailed(preMarker) ||',
        '_labRunStartChanged(preMarker, atStart) ||',
        '_labExternalStatesChanged( '
            'externalStatesBefore, externalStatesAfter, '
            ') ||',
        '!freshPre ||',
        'onPreRead.value != onAfterRead.value ||',
        'identityPreRead.value != '
            'identityAfterRead.value ||',
        'externalActiveBefore != externalBefore ||',
        '_labSnapshotsChanged(engineSnapshotsBefore, '
            'engineSnapshots) ||',
      ]) {
        expect(run, contains(leg), reason: leg);
        _before(run, leg, 'return await _runDpiLabGuarded(');
      }
      expect(_count(run, 'preMarker'), 6);
      // Round 13: + the mozillaStateAtStart capture
      // for the widened caveat gate; round 14 added
      // the warpMasqueTunAtStart read, round 15
      // dropped that suppression leg again.
      expect(_count(run, 'externalStatesBefore'), 4);
      expect(_count(run, 'externalStatesAfter'), 2);
    });

    test('census: Dart literal-transform invoke names', () {
      // invokeMethod('setXn'.replaceFirst('X','O'), …)
      // kept every round-8 count: the first literal is
      // plain. Pin what may FOLLOW the closing quote:
      // every first argument is a plain literal then
      // ',' or ')' — a transform call (.replaceFirst/
      // .replaceAll/.substring/.split/…) breaks it.
      final dartTree = _tree('lib', '.dart');
      expect(
        _treeRegexCount(
          dartTree,
          r"""invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*'[A-Za-z0-9_]+'\s*[,)]""",
        ),
        // PIN UPDATED by build 2192: 167->169 (the
        // two new SOCKS-fetch channel wrappers).
        169,
      );
      expect(
        _treeRegexCount(
          dartTree,
          r'invoke\w*Method\s*(<(?:[^<>]|<[^>]*>)*>)?\s*\(\s*"[A-Za-z0-9_]+"\s*[,)]',
        ),
        0,
      );
      // Transform directly on any invoke first literal,
      // named shapes zero as the readable twin.
      for (final verb in [
        'replaceFirst',
        'replaceAll',
        'substring',
        'split',
        'toLowerCase',
        'toUpperCase',
        'trim',
      ]) {
        expect(
          _treeRegexCount(
            dartTree,
            "invoke\\w*Method[^;]{0,80}?\\(\\s*"
            "'[A-Za-z0-9_]+'\\s*\\.$verb\\s*\\(",
          ),
          0,
          reason: verb,
        );
      }
    });

    test('census: native field reflection', () {
      // getField/getFields/.fields broke no round-8
      // count (only declared shapes censused).
      final native = _nativeTree();
      final plugin = {
        ..._treeExts('android/lantern-plugin-src', ['.kt', '.java']),
        ..._treeExts('android/libbox-plugin-src', ['.kt', '.java']),
      };
      for (final pattern in [
        r'\bgetField\s*\(',
        r'\bgetFields\s*\(',
        r'\.fields\b',
      ]) {
        expect(_treeRegexCount(native, pattern), 0, reason: pattern);
        expect(_treeRegexCount(plugin, pattern), 0, reason: pattern);
      }
    });

    test('census: gradle one-line / inline '
        'string-invoke / variable configuration / '
        'include anywhere', () {
      final gradleFiles = [
        'android/app/build.gradle.kts',
        'android/build.gradle.kts',
        'android/settings.gradle.kts',
      ];
      // Dependency-configuration calls extracted
      // ANYWHERE on a line (one-line dependencies{}
      // included), exact whole list; a variable
      // configuration name needs the config name as
      // a string literal, refused below.
      final appGradle = _flat(_src(gradleFiles[0]));
      expect(
        [
          for (final m in RegExp(
            r'\b(implementation|testImplementation|'
            r'androidTestImplementation|'
            r'debugImplementation|releaseImplementation|'
            r'api|runtimeOnly|compileOnly|kapt|ksp|'
            r'annotationProcessor)\s*\(([^)]*)\)',
          ).allMatches(appGradle))
            '${m.group(1)}(${m.group(2)})',
        ],
        [
          'implementation(files("libs/core.aar")',
          'implementation(files("libs/psiphon.aar")',
          'implementation(files("libs/urnetwork.aar")',
          'implementation(files("libs/wf.jar")',
          'implementation("androidx.core:core-ktx:1.13.1")',
          'implementation("com.squareup.okhttp3:okhttp:4.12.0")',
          'implementation("com.google.code.gson:gson:2.10.1")',
          'implementation("com.wgtunnel:backend:1.10.1")',
          'implementation("com.wgtunnel:backend-android-jni:1.10.1")',
          'implementation("com.wgtunnel:parser:1.10.1")',
          'implementation('
              '"org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")',
          'implementation("co.touchlab:kermit:2.2.0")',
          'testImplementation("junit:junit:4.13.2")',
          'testImplementation("org.json:json:20240303")',
        ],
      );
      expect(RegExp(r'\bdependencies\s*\{').allMatches(appGradle).length, 1);
      for (final path in gradleFiles) {
        final src = _flat(_src(path));
        for (final pattern in [
          // Inline string-invoke anywhere:
          // dependencies { "implementation"("evil") }.
          r"""["']\s*\(""",
          // Variable configuration/include name:
          // val cfg = "implementation"; cfg("evil").
          r"""["'](implementation|testImplementation|"""
              r"""androidTestImplementation|"""
              r"""debugImplementation|releaseImplementation|"""
              r"""api|runtimeOnly|compileOnly|kapt|ksp|"""
              r"""annotationProcessor|include|includeBuild)["']""",
          // Concatenated config name: "imple"+"mentation".
          r"""["']\s*\+""",
        ]) {
          expect(
            RegExp(pattern).allMatches(src).length,
            0,
            reason: '$path $pattern',
          );
        }
      }
      // Settings includes extracted anywhere (a
      // lambda include(it) joins the list and breaks
      // it), exact.
      final settings = _flat(_src(gradleFiles[2]));
      expect(
        [
          for (final m in RegExp(
            r'\binclude\s*\(([^)]*)\)',
          ).allMatches(settings))
            'include(${m.group(1)})',
        ],
        ['include(":app")'],
      );
      expect(
        [
          for (final m in RegExp(
            r'\bincludeBuild\s*\(([^)]*)\)',
          ).allMatches(settings))
            'includeBuild(${m.group(1)})',
        ],
        [r'includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")'],
      );
      // No dependency call hides in the other two
      // gradle files at all.
      for (final path in gradleFiles.sublist(1)) {
        expect(
          RegExp(
            r'\b(implementation|testImplementation|api|'
            r'runtimeOnly|compileOnly)\s*\(',
          ).allMatches(_flat(_src(path))).length,
          0,
          reason: path,
        );
      }
    });

    test('census: manifest application tag exact, '
        'meta-data/property exact whole', () {
      // Components/filters were exact; swapping
      // .EmberApplication (an onCreate start entry)
      // or adding application/service meta-data
      // broke no pin.
      final main = _src('android/app/src/main/AndroidManifest.xml')
          .replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
      expect(RegExp(r'<application\b').allMatches(main).length, 1);
      final app = RegExp(
        r'<application\b([^>]*)>',
        dotAll: true,
      ).firstMatch(main)!;
      expect(
        app.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim(),
        'android:banner="@drawable/tv_banner" '
        'android:label="@string/app_name" '
        'android:name=".EmberApplication" '
        'android:icon="@mipmap/ic_launcher" '
        'android:allowBackup="true" '
        'android:networkSecurityConfig='
        '"@xml/network_security_config" '
        'android:fullBackupContent="@xml/backup_rules" '
        'android:dataExtractionRules='
        '"@xml/data_extraction_rules"',
      );
      List<String> tags(String tag) => [
        for (final m in RegExp(
          '<$tag\\b([^>]*)/>',
          dotAll: true,
        ).allMatches(main))
          m.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim(),
      ];
      expect(RegExp(r'<meta-data\b').allMatches(main).length, 5);
      expect(tags('meta-data'), [
        'android:name="io.flutter.embedding.android.NormalTheme" '
            'android:resource="@style/NormalTheme"',
        'android:name="android.support.FILE_PROVIDER_PATHS" '
            'android:resource="@xml/ember_file_paths"',
        'android:name="android.service.quicksettings.TOGGLEABLE_TILE" '
            'android:value="true"',
        'android:name="android.appwidget.provider" '
            'android:resource="@xml/widget_connect_info"',
        'android:name="flutterEmbedding" android:value="2"',
      ]);
      expect(RegExp(r'<property\b').allMatches(main).length, 7);
      expect(tags('property'), [
        for (final what in [
          'A VPN that carries the device\'s traffic '
              'through an encrypted proxy.',
          'A VPN that carries the device\'s traffic '
              'through the Xray core.',
          'A VPN that carries the device\'s traffic '
              'through the Psiphon core.',
          'A VPN that carries the device\'s traffic '
              'through the Lantern core.',
          'A VPN that carries the device\'s traffic '
              'through the URnetwork core.',
          'A VPN that carries the device\'s traffic '
              'through the sing-box L3 bridge.',
          'A VPN that carries the device\'s traffic '
              'through the OpenVPN core.',
        ])
          'android:name='
              '"android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" '
              'android:value="$what"',
      ]);
    });
  });

  group('2191 R2191-1/R2191-3 round 10 — transport '
      'owner identity, Mozilla session identity, '
      'fresh pre-marker comparator, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('foreign-to-foreign swap judged per probe '
        'by transport owner identity, named another '
        'app', () {
      // Native identity whole: every VPN-transport
      // network's handle / owner uid / transport
      // session / link properties, sorted; empty
      // when none, unreadable on failure. Dropping
      // the owner/session/link legs (back to a
      // boolean or a handle alone) breaks it.
      final widget = kt('ConnectWidget.kt');
      expect(
        widget,
        contains(
          'fun vpnTransportIdentity(context: Context): '
          'String { val cm = context.getSystemService('
          'ConnectivityManager::class.java) '
          '?: return "unreadable" return try { '
          'val networks = cm.allNetworks '
          'val vpnEntries = networks.mapNotNull { network -> '
          'val caps = '
          'cm.getNetworkCapabilities(network) '
          '?: return@mapNotNull null '
          'if (!caps.hasTransport( '
          'NetworkCapabilities.TRANSPORT_VPN, ) ) { '
          'return@mapNotNull null } '
          'val ownerUid = '
          'if (Build.VERSION.SDK_INT >= '
          'Build.VERSION_CODES.Q ) { caps.ownerUid } '
          'else { -1 } '
          'val transportInfo = '
          'if (Build.VERSION.SDK_INT >= '
          'Build.VERSION_CODES.S ) { '
          'caps.transportInfo?.toString() ?: "" } '
          'else { "" } '
          'val link = cm.getLinkProperties(network) '
          'listOf( network.toString(), '
          'ownerUid.toString(), transportInfo, '
          'link?.interfaceName ?: "", '
          '(link?.mtu ?: 0).toString(),',
        ),
      );
      expect(
        widget,
        contains(
          'link?.dnsServers ?.map { it.hostAddress ?: "" } '
          '?.sorted() ?.joinToString(",") ?: "", '
          'link?.routes ?.map { '
          '"\${it.destination}/" + '
          '"\${it.gateway?.hostAddress}/" + '
          '"\${it.`interface`}" } '
          '?.sorted() ?.joinToString(",") ?: "", '
          'link?.linkAddresses ?.map { it.toString() } '
          '?.sorted() ?.joinToString(",") ?: "", '
          'link?.domains ?: "", '
          ').joinToString("|") } '
          'if (vpnEntries.isEmpty()) { "" } else { '
          'val underlying = networks.mapNotNull { network -> '
          'val caps = cm.getNetworkCapabilities(network) '
          '?: return@mapNotNull null '
          'if (caps.hasTransport( '
          'NetworkCapabilities.TRANSPORT_VPN, ) || '
          '!caps.hasCapability( '
          'NetworkCapabilities .NET_CAPABILITY_INTERNET, ) || '
          '!caps.hasCapability( '
          'NetworkCapabilities .NET_CAPABILITY_VALIDATED, ) ) { '
          'return@mapNotNull null } '
          'val transports = listOf( '
          'NetworkCapabilities.TRANSPORT_WIFI, '
          'NetworkCapabilities.TRANSPORT_CELLULAR, '
          'NetworkCapabilities.TRANSPORT_ETHERNET, '
          'NetworkCapabilities.TRANSPORT_BLUETOOTH, '
          ').filter { caps.hasTransport(it) } '
          '.joinToString(",") '
          'listOf( network.toString(), transports, '
          'cm.getLinkProperties(network) '
          '?.interfaceName ?: "", ).joinToString("|") '
          '}.sorted().joinToString(";") '
          'vpnEntries.sorted().joinToString(";") + '
          '"#under:" + '
          '(cm.activeNetwork?.toString() ?: "") + '
          '"/" + underlying } '
          '} catch (e: Exception) { "unreadable" } }',
        ),
      );
      expect(_count(widget, 'vpnTransportIdentity'), 1);
      // Sample carriage: base map (every merge
      // branch) + Dart parse + field default.
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          '"vpnTransportIdentity" to '
          'ConnectWidget.vpnTransportIdentity(this),',
        ),
      );
      expect(_count(main, 'vpnTransportIdentity'), 2);
      final platform = _flat(_src('lib/xray/xray_platform.dart'));
      expect(
        platform,
        contains(
          "vpnTransportIdentity: "
          "m['vpnTransportIdentity'] as String? ?? '',",
        ),
      );
      expect(_count(platform, 'vpnTransportIdentity'), 6);
      // Per-probe leg + naming: identity move (or
      // unreadable while up) cancels; a foreign
      // owner moving is named another app, never
      // another engine / gone.
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        perProbe,
        contains(
          'final transportIdentityChanged = '
          'sample.vpnTransportIdentity != '
          '_labTransportIdentityAtRunStart || '
          "sample.vpnTransportIdentity == 'unreadable'; "
          'final externalOnIdentityChanged = '
          'externalOnIdentityNow != null && '
          'externalOnIdentityNow != '
          '_labExternalOnIdentityAtRunStart; '
          'final foreignSwapped = '
          'foreignTransportNow && '
          'transportIdentityChanged; ',
        ),
      );
      expect(
        perProbe,
        contains(
          ': foreignAppeared || foreignSwapped '
          "? 'DPI Lab run cancelled: another app\\'s VPN '",
        ),
      );
      // The identity legs are IN externalChanged
      // (dropping either from the cancel condition
      // breaks this, not only the round-6 chain).
      expect(
        perProbe,
        contains(
          'final externalChanged = externalUnreadable || '
          'engineAppeared || externalStatesChanged || '
          'externalOnIdentityChanged || '
          'transportIdentityChanged || '
          'foreignAppeared ||',
        ),
      );
      // Baseline fields exact (declaration + reset +
      // assignment + per-probe read).
      expect(_count(flat, '_labTransportIdentityAtRunStart'), 4);
      expect(_count(flat, '_labExternalOnIdentityAtRunStart'), 4);
      // Start-window leg: the identity compare rides
      // _labRunStartChanged (pre-marker + settle).
      expect(
        flat,
        contains(
          'before.vpnTransportIdentity != '
          'after.vpnTransportIdentity;',
        ),
      );
    });

    test('Mozilla session identity: native connect '
        'generation, channel, per-probe leg', () {
      // Generation bumps: turnOn transition, service
      // restart transition, executed reconnect,
      // turnOff, onDestroy — exactly five, never on
      // a duplicate turnOn.
      final coreSvc = kt('CoreService.kt');
      expect(_count(coreSvc, 'connectGen++'), 5);
      expect(_count(coreSvc, 'var connectGen: Long = 0L'), 1);
      expect(
        coreSvc,
        contains(
          'if (on) { connectGen++ '
          'if (usesVpn(this)) {',
        ),
      );
      expect(_count(coreSvc, 'if (on) connectGen++'), 2);
      // Channel whole: on proven by the service flag
      // answers on/on-since/generation, off only on
      // a successful probe, failure is an error.
      final main = kt('MainActivity.kt');
      expect(
        main,
        contains(
          '"mozillaOnIdentity" -> { '
          'val probed = MobileRunning.probe '
          '{ mobile.Mobile.isOn() } '
          'when { CoreService.on -> result.success( '
          '"true/\${CoreService.onSinceMs}/" + '
          '"\${CoreService.connectGen}", ) '
          'probed.isSuccess -> result.success( '
          '"\${probed.getOrNull()}/0/" + '
          '"\${CoreService.connectGen}", ) '
          'else -> result.error( "core_init_failed",',
        ),
      );
      expect(_count(main, '"mozillaOnIdentity"'), 1);
      final androidCore = _flat(_src('lib/core/android_core.dart'));
      expect(
        androidCore,
        contains(
          'static Future<String?> mozillaOnIdentity() '
          'async { try { return await '
          "_channel.invokeMethod<String>('mozillaOnIdentity'); "
          '} catch (_) { return null; } }',
        ),
      );
      // Callback census: declaration + helper read +
      // the two run-start reads + helper name x2 in
      // the controller; one shell wiring, in
      // initState beside the on-state.
      // (Substring count: declaration + helper read
      // + two run-start reads + helper name x2 +
      // baseline field x4.)
      expect(_count(flat, 'labExternalOnIdentity'), 10);
      expect(_count(shellFlat, 'labExternalOnIdentity'), 1);
      final initState = _region(
        shell,
        'void initState() {',
        'void dispose() {',
      );
      expect(
        initState,
        contains(
          '_xray.labExternalOnIdentity = '
          '() => AndroidCore.mozillaOnIdentity();',
        ),
      );
      // Per-probe read before the sample, failed
      // read unreadable, move cancels named another
      // engine.
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      _before(
        perProbe,
        'await _labExternalOnIdentityNow();',
        'final sample = await _labStateSample();',
      );
      expect(
        perProbe,
        contains(
          'engineAppeared || externalStatesChanged || '
          'externalOnIdentityChanged '
          "? 'DPI Lab run cancelled: another engine '",
        ),
      );
      // Fresh-phase condition reads the identity
      // string's phase prefix (off/... is off, not
      // a fresh-read trigger every probe).
      expect(perProbe, contains("!mozillaBaselineState.startsWith('off/')"));
    });

    test('census: gradle root/settings injection, '
        'unlisted configurations, projectDir '
        'redirect', () {
      final gradleFiles = [
        'android/app/build.gradle.kts',
        'android/build.gradle.kts',
        'android/settings.gradle.kts',
      ];
      // The full configuration set, extracted in
      // ALL THREE files anywhere: app exact (the
      // round-9 list), root/settings empty — a
      // subprojects/allprojects/beforeProject
      // releaseImplementation (or debug/androidTest/
      // kapt/annotationProcessor/coreLibraryDesugaring
      // twin) in root/settings joins a list and
      // breaks it.
      const configs =
          'implementation|api|compileOnly|runtimeOnly|'
          'compileOnlyApi|testImplementation|'
          'testCompileOnly|testRuntimeOnly|'
          'testCompileOnlyApi|androidTestImplementation|'
          'androidTestCompileOnly|androidTestRuntimeOnly|'
          'debugImplementation|debugCompileOnly|'
          'debugRuntimeOnly|debugApi|'
          'releaseImplementation|releaseCompileOnly|'
          'releaseRuntimeOnly|releaseApi|'
          'coreLibraryDesugaring|kapt|ksp|'
          'annotationProcessor|lintChecks|lintPublish|'
          'classpath|provided|compile|runtime|'
          'testCompile|testRuntime|androidTestCompile|'
          'androidTestRuntime|detekt|ktlint|'
          'errorprone|checkerFramework|mockitoAgent|'
          'jacocoAgent|archives|default|signatures';
      List<String> depCalls(String path) => [
        for (final m in RegExp(
          '\\b($configs)\\s*\\(([^)]*)\\)',
        ).allMatches(_flat(_src(path))))
          '${m.group(1)}(${m.group(2)})',
      ];
      expect(depCalls(gradleFiles[0]).length, 14);
      expect(depCalls(gradleFiles[1]), isEmpty);
      expect(depCalls(gradleFiles[2]), isEmpty);
      // Every call inside the app dependencies block
      // exact, in order — an unlisted configuration
      // (coreLibraryDesugaring, a flavor
      // freeImplementation, dependencies.add) is a
      // new call name in this sequence.
      final appGradle = _flat(_src(gradleFiles[0]));
      final depBlock = appGradle.substring(appGradle.indexOf('dependencies {'));
      expect(
        [
          for (final m in RegExp(r'\b([A-Za-z_]\w*)\s*\(').allMatches(depBlock))
            m.group(1),
        ],
        [
          'implementation',
          'files',
          'implementation',
          'files',
          'implementation',
          'files',
          'implementation',
          'files',
          'implementation',
          'implementation',
          'implementation',
          'implementation',
          'implementation',
          'implementation',
          'implementation',
          'implementation',
          'testImplementation',
          'testImplementation',
        ],
      );
      // Injection shapes pinned by token counts:
      // dependencies only as the one app block (root/
      // settings have none to inject through),
      // allprojects/subprojects exactly the root
      // repository/build-dir shapes, and the
      // redirect/hook/configuration tokens zero or
      // exact everywhere.
      final counts = <String, List<int>>{
        'dependencies': [1, 0, 0],
        'allprojects': [0, 1, 0],
        'subprojects': [0, 2, 0],
        'evaluationDependsOn': [0, 1, 0],
      };
      for (final e in counts.entries) {
        for (var i = 0; i < 3; i++) {
          expect(
            RegExp('\\b${e.key}\\b')
                .allMatches(_flat(_src(gradleFiles[i])))
                .length,
            e.value[i],
            reason: '${gradleFiles[i]} ${e.key}',
          );
        }
      }
      for (final path in gradleFiles) {
        final src = _flat(_src(path));
        for (final pattern in [
          r'\bprojectDir\b',
          r'\bbeforeProject\b',
          r'\bafterProject\b',
          r'\bprojectsLoaded\b',
          r'\bprojectsEvaluated\b',
          r'\bsettingsEvaluated\b',
          r'\bconfigurations\b',
          r'\bbuildscript\b',
          r'\bproject\s*\(',
          r'\bapply\s*\(',
          r'\bapply\s+from\b',
          // Variable configuration name over the
          // FULL set (round 9 covered a subset).
          '["\']($configs)["\']',
        ]) {
          expect(
            RegExp(pattern).allMatches(src).length,
            0,
            reason: '$path $pattern',
          );
        }
      }
    });

    test('census: manifest uses-permission / '
        'uses-feature / queries / component '
        'attributes exact whole', () {
      String manifest(String rel) =>
          _src(rel).replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
      final main = manifest('android/app/src/main/AndroidManifest.xml');
      List<String> selfClosing(String src, String tag) => [
        for (final m in RegExp(
          '<$tag\\b([^>]*)/>',
          dotAll: true,
        ).allMatches(src))
          m.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim(),
      ];
      // Permissions exact whole (name + every
      // attribute): adding SYSTEM_ALERT_WINDOW (or
      // maxSdkVersion on an existing one) breaks
      // the list; the debug/profile manifests carry
      // INTERNET only.
      expect(selfClosing(main, 'uses-permission'), [
        'android:name="android.permission.INTERNET"',
        'android:name="android.permission.USE_BIOMETRIC"',
        'android:name="android.permission.ACCESS_NETWORK_STATE"',
        'android:name="android.permission.RECEIVE_BOOT_COMPLETED"',
        'android:name="android.permission.FOREGROUND_SERVICE"',
        'android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE"',
        'android:name="android.permission.POST_NOTIFICATIONS"',
        'android:name="android.permission.REQUEST_INSTALL_PACKAGES"',
        'android:name="android.permission.QUERY_ALL_PACKAGES" '
            'xmlns:tools="http://schemas.android.com/tools" '
            'tools:ignore="QueryAllPackagesPermission"',
      ]);
      for (final rel in [
        'android/app/src/debug/AndroidManifest.xml',
        'android/app/src/profile/AndroidManifest.xml',
      ]) {
        expect(selfClosing(manifest(rel), 'uses-permission'), [
          'android:name="android.permission.INTERNET"',
        ], reason: rel);
        expect(
          RegExp(r'<uses-').allMatches(manifest(rel)).length,
          1,
          reason: rel,
        );
      }
      expect(selfClosing(main, 'uses-feature'), [
        'android:name="android.software.leanback" '
            'android:required="false"',
        'android:name="android.hardware.touchscreen" '
            'android:required="false"',
      ]);
      // No other uses-* / permission-declaring
      // surface: uses-library child, uses-sdk,
      // permission/permission-group/tree,
      // instrumentation, screen declarations.
      expect(RegExp(r'<uses-').allMatches(main).length, 11);
      for (final tag in [
        'uses-library',
        'uses-sdk',
        'uses-permission-sdk-23',
        'uses-configuration',
        'permission',
        'permission-group',
        'permission-tree',
        'instrumentation',
        'supports-screens',
        'compatible-screens',
        'uses-gl-texture',
      ]) {
        expect(RegExp('<$tag\\b').allMatches(main).length, 0, reason: tag);
      }
      // Queries exact whole: one block, both intents
      // verbatim — a new queries intent (package
      // visibility for a start entry) breaks it.
      expect(RegExp(r'<queries\b').allMatches(main).length, 1);
      final queries = RegExp(
        r'<queries>(.*?)</queries>',
        dotAll: true,
      ).firstMatch(main)!;
      expect(
        queries.group(1)!.replaceAll(RegExp(r'\s+'), ' ').trim(),
        '<intent> <action '
        'android:name="android.intent.action.MAIN" /> '
        '<category '
        'android:name="android.intent.category.LAUNCHER" /> '
        '</intent> <intent> <action '
        'android:name="android.intent.action.PROCESS_TEXT"/> '
        '<data android:mimeType="text/plain"/> </intent>',
      );
      // Component opening tags exact whole, in
      // manifest order: every attribute (authorities,
      // permission, process, exported, enabled,
      // targetActivity, launchMode...) — changing
      // any one breaks its list.
      List<String> openingTags(String tag) => [
        for (final m in RegExp(
          '<$tag(?=[\\s>])[^>]*>',
          dotAll: true,
        ).allMatches(main))
          m
              .group(0)!
              .substring(tag.length + 1, m.group(0)!.length - 1)
              .replaceAll(RegExp(r'\s+'), ' ')
              .trim(),
      ];
      expect(openingTags('activity'), [
        'android:name=".MainActivity" '
            'android:exported="true" '
            'android:launchMode="singleTop" '
            'android:taskAffinity="" '
            'android:theme="@style/LaunchTheme" '
            'android:configChanges="orientation|keyboardHidden|'
            'keyboard|screenSize|smallestScreenSize|locale|'
            'layoutDirection|fontScale|screenLayout|density|'
            'uiMode" android:hardwareAccelerated="true" '
            'android:windowSoftInputMode="adjustResize"',
      ]);
      expect(openingTags('activity-alias'), [
        'android:name=".IconDefault" '
            'android:enabled="true" android:exported="true" '
            'android:icon="@mipmap/ic_launcher" '
            'android:label="@string/app_name" '
            'android:targetActivity=".MainActivity"',
        'android:name=".IconCamo" '
            'android:enabled="false" android:exported="true" '
            'android:icon="@mipmap/ic_launcher_camo" '
            'android:label="Notes" '
            'android:targetActivity=".MainActivity"',
      ]);
      expect(openingTags('provider'), [
        'android:name="androidx.core.content.FileProvider" '
            'android:authorities="\${applicationId}.fileprovider" '
            'android:exported="false" '
            'android:grantUriPermissions="true"',
      ]);
      String vpnService(String name, [String process = '']) =>
          'android:name="$name" $process'
          'android:exported="false" '
          'android:foregroundServiceType="specialUse" '
          'android:permission="android.permission.BIND_VPN_SERVICE"';
      expect(openingTags('service'), [
        vpnService('.CoreService'),
        vpnService('.XrayVpnService'),
        vpnService('.PsiphonVpnService', 'android:process=":psiphon" '),
        vpnService('.LanternVpnService', 'android:process=":lantern" '),
        vpnService('.UrVpnService', 'android:process=":urnetwork" '),
        vpnService('.BridgeVpnService', 'android:process=":bridge" '),
        vpnService('.OpenVpnService'),
        'android:name=".QuickTile" '
            'android:exported="true" '
            'android:icon="@drawable/ic_stat_logo" '
            'android:label="@string/app_name" '
            'android:permission="android.permission.BIND_QUICK_SETTINGS_TILE"',
      ]);
      expect(openingTags('receiver'), [
        'android:name=".ConnectWidget" '
            'android:exported="true" '
            'android:label="@string/widget_label"',
        'android:name=".ConnectWidget\$Toggle" '
            'android:exported="false" /',
        'android:name=".BootReceiver" '
            'android:exported="true"',
      ]);
    });
  });

  group('2191 R2191-1/R2191-3 round 11 — underlying '
      'path, sleep/wake generation, comparator pair '
      'first, census', () {
    String kt(String name) =>
        _flat(_src('android/app/src/main/kotlin/com/ralysnd/ember/$name'));

    test('underlying physical path rides the '
        'transport identity, judged per probe; '
        'observable limit stated in code', () {
      final widget = kt('ConnectWidget.kt');
      // The underlying segment whole (round-10 test
      // pins the TUN half + this segment adjacently):
      // validated non-VPN internet networks + the
      // default network, appended only while a VPN
      // transport is up. Dropping the validated/
      // internet discrimination, the active-network
      // leg or the VPN-up gate breaks it.
      expect(_count(widget, '#under:'), 1);
      expect(_count(widget, 'cm.activeNetwork'), 1);
      expect(_count(widget, 'NET_CAPABILITY_VALIDATED'), 1);
      expect(_count(widget, 'NET_CAPABILITY_INTERNET'), 1);
      expect(_count(widget, 'vpnEntries'), 3);
      expect(_count(widget, 'val underlying ='), 1);
      // The observable limit is stated where the
      // identity is built (comment, so read raw):
      // no platform underlying/egress identity for
      // another app's VPN exists to read.
      final raw = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/'
        'ConnectWidget.kt',
      );
      expect(raw, contains('Observable limit, stated plainly'));
      expect(raw, contains('setUnderlyingNetworks'));
      expect(raw, contains('persist-tun reconnect'));
      // Judged per probe + across the start window
      // by the same identity legs as round 10
      // (baseline + transportIdentityChanged +
      // _labRunStartChanged, pinned there); the
      // foreign naming covers an underlying move
      // under a foreign baseline.
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        perProbe,
        contains(
          'final foreignSwapped = '
          'foreignTransportNow && '
          'transportIdentityChanged; ',
        ),
      );
    });

    test('Mozilla sleep+wake generation: core bumps '
        'on sleep and wake, status field, identity '
        'string judged per probe', () {
      // Go core: the generation field, both bump
      // sites (falling asleep; controller install =
      // wake), the accessor and the status fill.
      // Dropping either bump (sleep-only or
      // wake-only) breaks the exact count.
      final sleep = _flat(_src('../core/internal/service/sleep.go'));
      final engine = _flat(_src('../core/internal/service/engine.go'));
      final dash = _flat(_src('../core/internal/service/dashboard_api.go'));
      expect(_count(sleep, 'sleepWakeGen'), 4);
      expect(_count(sleep, 'e.idle.sleepWakeGen++'), 1);
      expect(
        sleep,
        contains(
          'c, e.controller, e.idle.sleeping = '
          'e.controller, nil, time.Now() '
          'e.idle.sleepWakeGen++',
        ),
      );
      expect(_count(engine, 'engine.idle.sleepWakeGen++'), 1);
      expect(
        engine,
        contains(
          'engine.controller = controller '
          'engine.idle.sleeping = time.Time{}',
        ),
      );
      expect(
        dash,
        contains(
          'SleepWakeGeneration uint64 '
          '`json:"sleep_wake_generation"`',
        ),
      );
      expect(
        dash,
        contains(
          'SleepWakeGeneration: '
          'engine.sleepWakeGeneration(),',
        ),
      );
      // Dart carriage: model parse (absent field =
      // 0, an older core) + the identity string leg
      // beside sleeping-since (whole string pinned
      // in the round-9/10 test above).
      final models = _flat(_src('lib/core/models.dart'));
      expect(
        models,
        contains(
          "sleepWakeGeneration = "
          "(j['sleep_wake_generation'] as num?)"
          '?.toInt() ?? 0,',
        ),
      );
      expect(_count(models, 'sleepWakeGeneration'), 2);
      expect(_count(shellFlat, 'sleepWakeGeneration'), 1);
      // Per-probe judgement rides the external
      // states compare + the fresh read while
      // Mozilla is on/non-off (pinned round 9/10):
      // a generation move is a states move.
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        perProbe,
        contains(
          'final externalStatesChanged = '
          '_labExternalStatesChanged( '
          '_labExternalStatesAtRunStart, '
          'externalStatesNow, );',
        ),
      );
    });

    test('proxy-mode tap window: on/identity '
        'comparator pair before snapshot/sample/'
        'fresh, abort on move', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // Pair first, in order, before every other
      // comparator and the marker (adjacency chain
      // pinned in the SA-2 test above).
      _before(run, 'final onPreRead =', 'final identityPreRead =');
      _before(
        run,
        'final identityPreRead =',
        'final engineSnapshotsBeforeRead =',
      );
      _before(run, 'final identityPreRead =', 'final preMarkerRead =');
      _before(run, 'final identityPreRead =', 'final freshPreRead =');
      _before(run, 'final identityPreRead =', 'final externalStatesBefore =');
      // Judged against the post-settle pair, abort
      // before the sweep; a failed pair read aborts
      // fail-closed like every comparator.
      for (final leg in [
        '!onPreRead.ok ||',
        'onPreRead.value == null ||',
        'onPreRead.value != onAfterRead.value ||',
        '!identityPreRead.ok ||',
        'identityPreRead.value == null ||',
        'identityPreRead.value != '
            'identityAfterRead.value ||',
      ]) {
        expect(run, contains(leg), reason: leg);
        _before(run, leg, 'return await _runDpiLabGuarded(');
      }
      // Exactly one pair capture (no second,
      // post-landing capture to alias against).
      expect(_count(run, 'final onPreRead ='), 1);
      expect(_count(run, 'final identityPreRead ='), 1);
    });

    test('census: gradle repositories/maven/plugins/'
        'id exact in all three files, wrapper whole', () {
      final gradleFiles = [
        'android/app/build.gradle.kts',
        'android/build.gradle.kts',
        'android/settings.gradle.kts',
      ];
      final srcs = [for (final f in gradleFiles) _flat(_src(f))];
      // Word counts exact per file [app, root,
      // settings]: a repositories/maven/plugins/id
      // insertion anywhere (evil maven first in
      // allprojects, a settings pluginManagement
      // repository, an app plugins id) moves one.
      final counts = <String, List<int>>{
        'repositories': [0, 1, 1],
        'plugins': [1, 0, 1],
        'pluginManagement': [0, 0, 1],
        'url': [0, 2, 0],
        'uri': [0, 1, 0],
        'includeGroup': [0, 2, 0],
      };
      for (final e in counts.entries) {
        for (var i = 0; i < 3; i++) {
          expect(
            RegExp('\\b${e.key}\\b').allMatches(srcs[i]).length,
            e.value[i],
            reason: '${gradleFiles[i]} ${e.key}',
          );
        }
      }
      // Repository calls exact (the words alone
      // also match coordinate strings).
      expect(_count(srcs[0], 'google()'), 0);
      expect(_count(srcs[1], 'google()'), 1);
      expect(_count(srcs[2], 'google()'), 1);
      expect(_count(srcs[0], 'mavenCentral()'), 0);
      expect(_count(srcs[1], 'mavenCentral()'), 1);
      expect(_count(srcs[2], 'mavenCentral()'), 1);
      expect(_count(srcs[0], 'gradlePluginPortal()'), 0);
      expect(_count(srcs[1], 'gradlePluginPortal()'), 0);
      expect(_count(srcs[2], 'gradlePluginPortal()'), 1);
      // maven blocks (the word alone also matches
      // the local-maven seed path string).
      expect(RegExp(r'\bmaven\s*\{').allMatches(srcs[0]).length, 0);
      expect(RegExp(r'\bmaven\s*\{').allMatches(srcs[1]).length, 2);
      expect(RegExp(r'\bmaven\s*\{').allMatches(srcs[2]).length, 0);
      expect(_count(srcs[0], 'id('), 2);
      expect(_count(srcs[1], 'id('), 0);
      expect(_count(srcs[2], 'id('), 3);
      // Repository-handler alternatives zero
      // everywhere (a mavenLocal/ivy/flatDir block
      // is a repository the counts above miss).
      for (var i = 0; i < 3; i++) {
        for (final pattern in [
          r'\bmavenLocal\b',
          r'\bivy\b',
          r'\bflatDir\b',
          r'\bcredentials\b',
          r'\bexclusiveContent\b',
          r'\bpluginRepositories\b',
          r'\bdependencyResolutionManagement\b',
          r'\brepositoriesMode\b',
        ]) {
          expect(
            RegExp(pattern).allMatches(srcs[i]).length,
            0,
            reason: '${gradleFiles[i]} $pattern',
          );
        }
      }
      // The blocks whole, in order: app plugins,
      // root allprojects repositories (google,
      // mavenCentral, the content-filtered local
      // seed, the content-filtered JitPack — any
      // substitution/reorder breaks it), settings
      // pluginManagement repositories + plugins
      // with versions/apply exact.
      expect(
        srcs[0],
        contains(
          'plugins { id("com.android.application") '
          'id("dev.flutter.flutter-gradle-plugin") }',
        ),
      );
      expect(
        srcs[1],
        contains(
          'allprojects { repositories { google() '
          'mavenCentral() maven { url = '
          'rootProject.layout.projectDirectory '
          '.dir("../../../toolchain/local-maven") '
          '.asFile .toURI() content { '
          'includeGroup("com.github.topjohnwu.libsu") '
          '} } maven { url = uri("https://jitpack.io") '
          'content { '
          'includeGroup("com.github.topjohnwu.libsu") '
          '} } } }',
        ),
      );
      expect(
        srcs[2],
        contains(
          'repositories { google() mavenCentral() '
          'gradlePluginPortal() }',
        ),
      );
      expect(
        srcs[2],
        contains(
          'plugins { '
          'id("dev.flutter.flutter-plugin-loader") '
          'version "1.0.0" '
          'id("com.android.application") '
          'version "9.1.0" apply false '
          'id("org.jetbrains.kotlin.android") '
          'version "2.4.0" apply false }',
        ),
      );
      // Wrapper properties whole: a distributionUrl
      // substitution (the whole Gradle distribution)
      // or any added property breaks it.
      expect(
        _src('android/gradle/wrapper/gradle-wrapper.properties'),
        'distributionBase=GRADLE_USER_HOME\n'
        'distributionPath=wrapper/dists\n'
        'zipStoreBase=GRADLE_USER_HOME\n'
        'zipStorePath=wrapper/dists\n'
        'distributionUrl=https\\://services.gradle.org/'
        'distributions/gradle-9.3.1-all.zip\n',
      );
    });

    test('census: manifest root exact, profileable/'
        'path-permission/grant-uri-permission/'
        'attribution absent', () {
      String manifest(String rel) =>
          _src(rel).replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
      final manifests = [
        'android/app/src/main/AndroidManifest.xml',
        'android/app/src/debug/AndroidManifest.xml',
        'android/app/src/profile/AndroidManifest.xml',
      ];
      for (final rel in manifests) {
        final src = manifest(rel);
        // Root tag exact whole, exactly one: a
        // sharedUserId / installLocation /
        // targetSandboxVersion attribute breaks it.
        final roots = [
          for (final m in RegExp(
            r'<manifest(?=[\s>])[^>]*>',
            dotAll: true,
          ).allMatches(src))
            m.group(0)!.replaceAll(RegExp(r'\s+'), ' ').trim(),
        ];
        expect(roots, [
          '<manifest xmlns:android='
              '"http://schemas.android.com/apk/res/android">',
        ], reason: rel);
        // The child surface the component-tag census
        // cannot see, zero in every manifest.
        for (final tag in [
          'profileable',
          'path-permission',
          'grant-uri-permission',
          'attribution',
        ]) {
          expect(
            RegExp('<$tag\\b').allMatches(src).length,
            0,
            reason: '$rel $tag',
          );
        }
        for (final attr in [
          'android:sharedUserId',
          'android:installLocation',
          'android:targetSandboxVersion',
          'android:shell',
        ]) {
          expect(src.contains(attr), isFalse, reason: '$rel $attr');
        }
      }
    });

    test('census: DependencyHandler::add and '
        'char-array configuration shapes zero', () {
      final gradleFiles = [
        'android/app/build.gradle.kts',
        'android/build.gradle.kts',
        'android/settings.gradle.kts',
      ];
      for (final path in gradleFiles) {
        final src = _flat(_src(path));
        // The method-reference add carries no
        // dependencies/configurations/add( token:
        // refuse the reference operator, the handler
        // type and the char/byte-array name builders
        // outright, in every file.
        for (final pattern in [
          r'::',
          r'\bDependencyHandler\b',
          r'\bcharArrayOf\b',
          r'\bbyteArrayOf\b',
          r'\bgetByType\b',
          r'\bextensions\b',
          r'\bString\s*\(\s*char',
          r'\btoCharArray\b',
          r'\bjoinToString\b',
        ]) {
          expect(
            RegExp(pattern).allMatches(src).length,
            0,
            reason: '$path $pattern',
          );
        }
      }
    });
  });
  group('2191 R2191-1/R2191-3 round 12 — underlying '
      'scope + journal caveat, session generation, '
      'whole-file census', () {
    test('underlying scope exact: set-changing only, '
        'unvalidated deliberately excluded, journal '
        'caveat on borrowed foreign baseline', () {
      final raw = _src(
        'android/app/src/main/kotlin/com/ralysnd/ember/'
        'ConnectWidget.kt',
      );
      // Comment scope (raw read): no unqualified
      // handover claim survives; the set/roam/
      // unvalidated limits and the not-included
      // decision with its false-cancel reason are
      // stated where the identity is built.
      expect(raw, contains('SET-CHANGING'));
      expect(raw, contains('names the validated SET, not'));
      expect(raw, contains('roam between two'));
      expect(raw, contains('already-validated networks'));
      expect(raw, contains('Unvalidated internet networks'));
      expect(raw, contains('deliberately NOT included'));
      expect(raw, contains('false-cancel a borrowed'));
      expect(
        raw.contains('Wi-Fi<->cellular handover the foreign VPN'),
        isFalse,
      );
      // Signal unchanged: validated-only discrimination
      // exact (including unvalidated networks would
      // drop/move these counts).
      final widget = _flat(raw);
      expect(_count(widget, 'NET_CAPABILITY_VALIDATED'), 1);
      expect(_count(widget, 'NET_CAPABILITY_INTERNET'), 1);
      expect(_count(widget, '#under:'), 1);
      // Journal caveat: fixed string, gated on any
      // baselined transport, no suppression leg
      // (rounds 13-17 — whole gate pinned in the
      // round-13/14/15 group; this pin keeps the
      // call + string), before the sweep, exactly
      // once; no identity data interpolated.
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      expect(
        run,
        contains(
          'if (atStart.vpnTransportUp || '
          'atStart.vpnTransportIdentity == '
          '\'unreadable\') { '
          "diagnostics.add( 'dpilab', "
          "'DPI Lab note: a VPN transport is part of ' "
          "'the borrowed baseline for this run; if ' "
          "'it is another app\\'s VPN, an ' "
          "'egress switch behind the same tunnel ' "
          "'cannot be seen, so verdicts may span it.', "
          'ok: false, ); }',
        ),
      );
      expect(_count(flat, 'egress switch behind the same tunnel'), 1);
      _before(
        run,
        'egress switch behind the same tunnel',
        'return await _runDpiLabGuarded(',
      );
      // Baselined before the caveat reads it (the
      // assignment precedes the gate).
      _before(
        run,
        '_labForeignTransportAtRunStart =',
        'if (atStart.vpnTransportUp ||',
      );
    });

    test('Mozilla session generation: swapSession '
        'choke point, status field, identity legs '
        'judged per probe + run start', () {
      // Go core: generation field + the single bump
      // inside swapSession (all three replacement
      // paths pass through it; a bump anywhere else
      // or a second current-install breaks counts),
      // accessor, status field + fill.
      final ctrl = _flat(_src('../core/internal/proxy/controller.go'));
      expect(_count(ctrl, 'sessionGen'), 3);
      expect(_count(ctrl, 'c.sessionGen++'), 1);
      expect(_count(ctrl, 'c.current = &managedSession{'), 1);
      expect(
        ctrl,
        contains(
          'old := c.current c.sessionGen++ '
          'c.current = &managedSession{',
        ),
      );
      expect(
        ctrl,
        contains(
          'func (c *Controller) SessionGeneration() '
          'uint64 { c.mu.Lock() defer c.mu.Unlock() '
          'return c.sessionGen }',
        ),
      );
      // The three swap callers exact (Reconnect,
      // redial, adoptPass) — a replacement path
      // bypassing the choke point moves this.
      final renewal = _flat(_src('../core/internal/proxy/renewal.go'));
      expect(_count(ctrl, 'c.swapSession('), 1);
      expect(_count(renewal, 'c.swapSession('), 2);
      final dash = _flat(_src('../core/internal/service/dashboard_api.go'));
      expect(
        dash,
        contains(
          'SessionGeneration uint64 '
          '`json:"session_generation"`',
        ),
      );
      expect(
        dash,
        contains(
          'sessionGeneration = '
          'controller.SessionGeneration()',
        ),
      );
      expect(dash, contains('SessionGeneration: sessionGeneration,'));
      // Dart carriage: model parse (absent = 0) +
      // identity legs beside sleep-wake (whole
      // string pinned in the round-9/10 test).
      final models = _flat(_src('lib/core/models.dart'));
      expect(
        models,
        contains(
          "sessionGeneration = "
          "(j['session_generation'] as num?)"
          '?.toInt() ?? 0,',
        ),
      );
      expect(_count(models, 'sessionGeneration'), 2);
      expect(_count(shellFlat, 'sessionGeneration'), 1);
      expect(_count(shellFlat, 'networkChangedAt'), 1);
      // Judged per probe + across run start: the
      // legs ride labExternalEngineStates, whose
      // pre-marker/post-settle captures and
      // per-probe compare are pinned round 9/10/11
      // (externalStatesBefore/After abort leg +
      // externalStatesChanged per probe).
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      expect(
        run,
        contains(
          '_labExternalStatesChanged( '
          'externalStatesBefore, externalStatesAfter, '
          ') ||',
        ),
      );
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        perProbe,
        contains(
          'final externalStatesChanged = '
          '_labExternalStatesChanged( '
          '_labExternalStatesAtRunStart, '
          'externalStatesNow, );',
        ),
      );
    });

    test('census: three gradle files + '
        'gradle.properties whole by SHA-256', () {
      // Whole-file exact: any top-level code, second
      // android/buildTypes block, signing change or
      // property (jvmargs/javaagent, systemProp.*,
      // injected signing) anywhere in these files
      // breaks its hash. A deliberate build change
      // re-pins the hash in the same commit, review-
      // visible. Lengths pinned beside the hashes.
      const pinned = <String, (int, String)>{
        'android/app/build.gradle.kts': (
          14344,
          'aaf02acfc0cf82c718c83da485ae8df4a165575a5'
              'adfc69375c17e361f26b945',
        ),
        'android/build.gradle.kts': (
          2621,
          '53af6dac185c154cb589cbda4f0964aa93e84bbe'
              'b443fa6af89749a3417fb047',
        ),
        'android/settings.gradle.kts': (
          770,
          '016759283e88ade6eba92910583feeef88b96283'
              '9b957aa414296afd2952d122',
        ),
        'android/gradle.properties': (
          673,
          '7455d677b94b6df156e5b212e32a8825c19f5f9a'
              '039e06cd1be86dd47d7640b4',
        ),
      };
      for (final e in pinned.entries) {
        final bytes = File(e.key).readAsBytesSync();
        expect(bytes.length, e.value.$1, reason: e.key);
        expect(sha256Hex(bytes), e.value.$2, reason: e.key);
      }
    });

    test('census: debug/profile application element '
        'absent', () {
      // Main's application tag is exact (round 10);
      // debug/profile carried none and theirs was
      // unread — an application element there
      // (name/allowBackup/networkSecurityConfig
      // override for debug/profile builds) now
      // breaks this. Comments stripped first.
      for (final rel in [
        'android/app/src/debug/AndroidManifest.xml',
        'android/app/src/profile/AndroidManifest.xml',
      ]) {
        final src = _src(rel)
            .replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
        expect(
          RegExp(r'<application(?=[\s>])').allMatches(src).length,
          0,
          reason: rel,
        );
        expect(src.contains('</application>'), isFalse, reason: rel);
      }
    });
  });

  group('2191 R2191-1/R2191-3 rounds 13-16 — '
      'pool-slot generation, widened caveat, '
      'census exact sets', () {
    test('pool-slot generation: affinity-move + '
        'unaccounted-emptying + fallback-serve + '
        'replenish-install bumps (exact counts, no '
        'double bump; bump at the move itself, '
        'suppression per leg never per call), '
        'status field, identity leg judged per '
        'probe + run start; h1 not bumped', () {
      // Go pool: the counter, exactly five bump
      // sites (setClientFallback affinity move,
      // rememberClientSlot affinity move,
      // retireSlot emptying only when the leg's
      // move did not already bump — accounted —
      // fallback serve only when the call bumped
      // nothing yet and the serve moved nothing,
      // replenish install), four fellBack setters
      // (unhealthy retire, retired-skip,
      // saturation, rebuildable failure), four
      // bumpedInCall setters (move + emptying
      // behind each of the two retire legs).
      // Round 16: accounting at the serve left
      // mismatch+unserved, emptied-then-mismatch
      // spanning the baseline and the
      // move-before-bump probe window unjudged;
      // the move bumps under mu with the
      // assignment. A bump anywhere else (per
      // tunnel / per h1 dial / routine serving),
      // a double bump on move+empty+serve, a
      // serve bump after a move/emptying bump in
      // the same call, or call-scoped suppression
      // of a second distinct move moves these.
      final pool = _flat(_src('../core/internal/proxy/pool.go'));
      // (slotGen field + 5 bumps + Load + the
      // slotGeneration accessor name.)
      expect(_count(pool, 'slotGen'), 8);
      expect(_count(pool, 'slotGen atomic.Uint64'), 1);
      expect(_count(pool, 'p.slotGen.Add(1)'), 5);
      expect(_count(pool, 'fellBack := false'), 1);
      expect(_count(pool, 'fellBack = true'), 4);
      expect(_count(pool, 'bumpedInCall := false'), 1);
      expect(_count(pool, 'bumpedInCall = true'), 4);
      expect(_count(pool, 'emptiedInCall'), 0);
      expect(_count(pool, 'retiredInCall'), 0);
      // retireSlot definition + its two call sites,
      // both passing the leg's move-accounted bool
      // and judging the emptied-bool; both affinity
      // movers defined once, called from their
      // legs only, each reporting the actual move.
      expect(_count(pool, 'retireSlot('), 3);
      expect(_count(pool, 'if p.retireSlot(slot, pooled, moved) {'), 2);
      expect(_count(pool, 'expected.retire()'), 2);
      expect(_count(pool, 'setClientFallback('), 3);
      expect(_count(pool, 'moved := p.setClientFallback('), 2);
      expect(_count(pool, 'rememberClientSlot('), 2);
      expect(_count(pool, 'rememberMoved := p.rememberClientSlot('), 1);
      // Both retire legs whole in shape: move
      // first (bump at the move), then the retire
      // judged with that leg's accounted bool —
      // moving the bump back to the serve, or
      // suppressing on the whole call, breaks
      // these adjacencies.
      expect(
        _count(
          pool,
          'moved := p.setClientFallback(clientKey, '
          'start, slot, (slot+1)%len(p.sessions)) '
          'if moved { bumpedInCall = true }',
        ),
        2,
      );
      expect(
        pool,
        contains(
          'if err == nil { rememberMoved := '
          'p.rememberClientSlot(clientKey, start, slot) '
          'if fellBack && !bumpedInCall && '
          '!rememberMoved { p.slotGen.Add(1) }',
        ),
      );
      // The affinity movers whole: bump under mu
      // with the assignment, only on an actual
      // change of slot, reporting the move.
      expect(
        pool,
        contains(
          'func (p *proxySessionPool) '
          'setClientFallback(clientKey string, '
          'initialSlot, failedSlot, fallbackSlot int) '
          'bool { if clientKey == "" { return false } '
          'p.mu.Lock() defer p.mu.Unlock() '
          'currentSlot, ok := p.clientSlots[clientKey] '
          'if !p.closed && ok && '
          'currentSlot != fallbackSlot && '
          '(currentSlot == initialSlot || '
          'currentSlot == failedSlot || '
          'p.sessions[currentSlot] == nil) { '
          'p.clientSlots[clientKey] = fallbackSlot '
          'p.slotGen.Add(1) return true } '
          'return false }',
        ),
      );
      expect(
        pool,
        contains(
          'func (p *proxySessionPool) '
          'rememberClientSlot(clientKey string, '
          'initialSlot, actualSlot int) bool { '
          'if clientKey == "" { return false } '
          'p.mu.Lock() defer p.mu.Unlock() '
          'currentSlot, ok := p.clientSlots[clientKey] '
          'if !p.closed && ok && '
          'currentSlot != actualSlot && '
          '(currentSlot == initialSlot || '
          'p.sessions[currentSlot] == nil) { '
          'p.clientSlots[clientKey] = actualSlot '
          'p.slotGen.Add(1) return true } '
          'return false }',
        ),
      );
      // The retired-skip leg whole: an acquire
      // failure that needs no retire (the slot was
      // retired under this tunnel) is a fallback
      // serve, never a silent skip.
      expect(pool, contains('} else { fellBack = true } continue }'));
      // The emptying bump whole: nil + bump under
      // mu before retire() (no retire window),
      // bumped only when the leg's affinity move
      // did not already account it (round 16 —
      // dropping the accounted guard double-bumps
      // move+empty; dropping the bump unjudges
      // round-robin / no-move emptyings), the
      // empties-nothing leg bumps nothing and
      // reports false, the emptying leg reports
      // true (round 15).
      expect(
        pool,
        contains(
          'func (p *proxySessionPool) retireSlot(i int, '
          'expected *pooledProxySession, '
          'accounted bool) bool { '
          'p.mu.Lock() '
          'if p.closed || i < 0 || i >= len(p.sessions) '
          '|| p.sessions[i] != expected { p.mu.Unlock() '
          'expected.retire() return false } '
          'p.sessions[i] = nil '
          'if !accounted { p.slotGen.Add(1) } '
          'p.mu.Unlock() expected.retire() '
          'go p.replenishSlot(i) return true }',
        ),
      );
      expect(
        pool,
        contains(
          'p.sessions[i] = pooled p.slotGen.Add(1) '
          'p.mu.Unlock()',
        ),
      );
      expect(
        pool,
        contains(
          'func (p *proxySessionPool) '
          'slotGeneration() uint64 { if p == nil { '
          'return 0 } return p.slotGen.Load() }',
        ),
      );
      // h1 fresh-per-tunnel dials are named in the
      // journal, never bumped.
      final h1 = _flat(_src('../core/internal/proxy/upstream_h1.go'));
      expect(_count(h1, 'slotGen'), 0);
      expect(_count(h1, 'SlotGeneration'), 0);
      // Controller accessor reads the CURRENT pool
      // only; non-pool / no session read 0.
      final ctrl = _flat(_src('../core/internal/proxy/controller.go'));
      expect(_count(ctrl, 'PoolSlotGeneration'), 1);
      expect(
        ctrl,
        contains(
          'func (c *Controller) PoolSlotGeneration() '
          'uint64 { c.mu.Lock() defer c.mu.Unlock() '
          'if c.current == nil { return 0 } '
          'if pool, ok := c.current.session.'
          '(*proxySessionPool); ok { '
          'return pool.slotGeneration() } return 0 }',
        ),
      );
      // Status field + fill beside session_generation.
      final dash = _flat(_src('../core/internal/service/dashboard_api.go'));
      expect(
        dash,
        contains(
          'PoolSlotGeneration uint64 '
          '`json:"pool_slot_generation"`',
        ),
      );
      expect(
        dash,
        contains(
          'poolSlotGeneration = '
          'controller.PoolSlotGeneration()',
        ),
      );
      expect(dash, contains('PoolSlotGeneration: poolSlotGeneration,'));
      // Dart carriage: model parse (absent = 0) +
      // identity leg between session generation and
      // network-changed-at (whole string pinned in
      // the round-9 test).
      final models = _flat(_src('lib/core/models.dart'));
      expect(
        models,
        contains(
          "poolSlotGeneration = "
          "(j['pool_slot_generation'] as num?)"
          '?.toInt() ?? 0,',
        ),
      );
      expect(_count(models, 'poolSlotGeneration'), 2);
      expect(_count(shellFlat, 'poolSlotGeneration'), 1);
      expect(
        shellFlat,
        contains(
          "'\${core.status!.proxy?.sessionGeneration}/' "
          "'\${core.status!.proxy?.poolSlotGeneration}/' "
          "'\${core.status!.networkChangedAt"
          "?.millisecondsSinceEpoch}/'",
        ),
      );
      // Judged per probe + across run start: the leg
      // rides labExternalEngineStates, whose
      // pre-marker/post-settle captures and
      // per-probe compare are pinned round 9/10/11.
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      expect(
        run,
        contains(
          '_labExternalStatesChanged( '
          'externalStatesBefore, externalStatesAfter, '
          ') ||',
        ),
      );
      final perProbe = _region(
        controller,
        'Future<void> _checkLabNativeStopSeq()',
        'void _releaseLabPhaseConnecting()',
      );
      expect(
        perProbe,
        contains(
          'final externalStatesChanged = '
          '_labExternalStatesChanged( '
          '_labExternalStatesAtRunStart, '
          'externalStatesNow, );',
        ),
      );
    });

    test('caveat gate widened: any baselined '
        'transport, no suppression leg (connected '
        'proxy-only Psiphon/WARP/MASQUE included, '
        'no tunRunning / bridgeRunning / running / '
        'killSwitchHeld suppression), Mozilla note '
        'exact '
        '(proven events, conditional h1); '
        'appearance baseline unchanged', () {
      final run = _region(
        controller,
        'Future<List<DpiLabResult>> runDpiLab(',
        'Future<List<DpiLabResult>> _runDpiLabGuarded(',
      );
      // Whole widened gate + both fixed strings
      // (adjacency to baseline/sweep pinned in the
      // SA-2 test). Re-adding a connected-snapshot
      // exclusion, re-adding a WARP/MASQUE
      // tunRunning suppression leg (round 15: the
      // poll-cached shared-TUN flag never proves
      // ownership, so the conditional note fires
      // beside a borrowed WARP/MASQUE TUN too),
      // re-adding the bridgeRunning suppression
      // (round 16: a cross-process claim file, not
      // proven ownership — a killed :bridge leaves
      // it beside a foreign TUN indefinitely, so
      // the conditional note fires beside a
      // borrowed Bridge TUN too; the claim still
      // baselines below, exactly once), re-adding
      // the running / killSwitchHeld suppression
      // (round 17: in-process statics that clear
      // only after async revoke teardown — queued
      // stopTunnel, clears after stopUnderlay +
      // stopProcesses with no try/finally, AWG
      // from a backend snapshot — so a foreign TUN
      // beside a tearing-down Ember session
      // suppressed the note; both still baseline
      // below, exactly once each), or
      // restoring the overclaiming Mozilla wording
      // breaks this.
      expect(
        run,
        contains(
          "final mozillaStateAtStart = "
          "externalStatesBefore['mozilla']; "
          'final mozillaBorrowedAtStart = '
          '(onAfterRead.value ?? false) || '
          '(mozillaStateAtStart != null && '
          "!mozillaStateAtStart.startsWith('off/') && "
          "mozillaStateAtStart != 'unknown'); "
          'if (atStart.vpnTransportUp || '
          'atStart.vpnTransportIdentity == '
          '\'unreadable\') {',
        ),
      );
      expect(_count(run, 'atStart.bridgeRunning'), 1);
      // Round 17: running / killSwitchHeld read
      // only by their baseline assignments — a
      // suppression leg re-added anywhere in the
      // run moves either count.
      expect(_count(run, 'atStart.running'), 1);
      expect(_count(run, 'atStart.killSwitchHeld'), 1);
      expect(
        run,
        contains(
          '_labBridgeRunningAtRunStart = '
          'atStart.bridgeRunning;',
        ),
      );
      expect(_count(run, 'snapshotHoldAtStart'), 0);
      expect(_count(run, 'snapshotConnectedAtStart'), 0);
      expect(_count(run, 'warpMasqueTunAtStart'), 0);
      expect(_count(flat, 'warpMasqueTunAtStart'), 0);
      expect(_count(run, 'mozillaBorrowedAtStart'), 2);
      expect(_count(run, 'mozillaStateAtStart'), 4);
      expect(_count(flat, 'egress switch behind the same tunnel'), 1);
      expect(_count(flat, 'transport is h1, it dials fresh for'), 1);
      expect(_count(flat, 'h1 transport dials fresh for'), 0);
      expect(
        run,
        contains(
          'if (mozillaBorrowedAtStart) { '
          "diagnostics.add( 'dpilab', "
          "'DPI Lab note: Mozilla is part of the ' "
          "'borrowed baseline for this run; a pooled ' "
          "'upstream affinity move, slot emptying, ' "
          "'fallback serve or replenishment moves a ' "
          "'generation and cancels the run; if the ' "
          "'transport is h1, it dials fresh for ' "
          "'every tunnel, so its egress may churn ' "
          "'per tunnel unseen.', "
          'ok: false, ); }',
        ),
      );
      // The appearance/swap baseline itself is
      // unchanged: pure foreign only, exactly as
      // round 9/12 judged it.
      expect(
        run,
        contains(
          '_labForeignTransportAtRunStart = '
          '_labForeignTransport(atStart, '
          'onAfterRead.value, externalBefore) && '
          '!engineSnapshots.values.any'
          '((s) => s.present);',
        ),
      );
      _before(
        run,
        'transport is h1, it dials fresh for',
        'return await _runDpiLabGuarded(',
      );
    });

    test('census: gradle.properties set exact '
        '(app subproject absent), proguard-rules.pro '
        'whole by SHA-256', () {
      // Round 12 pinned the ROOT gradle.properties
      // whole; a subproject one (android/app/) is
      // read by Gradle for :app properties and sat
      // outside. The file set under android/ is
      // exact, and the app one absent by name.
      final props = [
        for (final e in Directory('android').listSync(recursive: true))
          if (e is File && e.path.split('/').last == 'gradle.properties')
            e.path,
      ]..sort();
      expect(props, ['android/gradle.properties']);
      expect(File('android/app/gradle.properties').existsSync(), isFalse);
      // proguard-rules.pro is referenced by the
      // hash-pinned app gradle but its content was
      // pinned nowhere: a -keep / -dontobfuscate /
      // -include line changes what R8 strips or
      // renames in release. Whole-file exact.
      final bytes = File('android/app/proguard-rules.pro').readAsBytesSync();
      expect(bytes.length, 3402);
      expect(
        sha256Hex(bytes),
        '14df6fd48e2876782f12e7221898098e4f7c5057c'
        '488e65943bd5c4013f981f3',
      );
    });

    test('census: debug/profile file set exact '
        '(manifest only — res/assets/jniLibs/java '
        'resources unread no longer)', () {
      // The native census reads .kt/.java in
      // debug/profile and round 12 pinned their
      // manifest application absence, but non-code
      // source sets (res, assets, jniLibs .so,
      // java resources / META-INF/services) merge
      // into debug/profile APKs unread. The whole
      // file set is exact: manifest only today.
      for (final root in ['android/app/src/debug', 'android/app/src/profile']) {
        final files = [
          for (final e in Directory(root).listSync(recursive: true))
            if (e is File) e.path,
        ]..sort();
        expect(files, ['$root/AndroidManifest.xml'], reason: root);
      }
    });
  });
  group('2191 R2191-3 round 14 — local/key '
      'property key sets, wrapper content, '
      'debug/profile manifest content', () {
    // Property KEY names, plus (round 19) the
    // three local.properties PATH values judged
    // as places: values are machine-local
    // (local.properties) or secret
    // (key.properties) and are never printed —
    // no value in any assertion actual, reason,
    // or failure message. The key parser returns
    // keys and drops the rest of each line
    // unread; the round-19 value parser retains
    // only flutter.sdk / sdk.dir / cmake.dir for
    // the anchor comparison and drops every
    // other value unjudged. A planted extra key,
    // a duplicate key (Java Properties is
    // last-wins, so a duplicate could shadow),
    // or an escaped-separator key (parsed
    // truncated, outside the pinned set) all
    // break the pins below.
    List<String> propertyKeys(String rel) {
      final keys = <String>[];
      for (final raw in File(rel).readAsLinesSync()) {
        final line = raw.trim();
        if (line.isEmpty || line.startsWith('#') || line.startsWith('!')) {
          continue;
        }
        final sep = line.indexOf(RegExp(r'[=:\s]'));
        keys.add(sep < 0 ? line : line.substring(0, sep));
      }
      return keys;
    }

    test('census: local.properties / key.properties '
        'key sets pinned, local path values anchored '
        '(values compared, never printed; absent '
        'handled for CI)', () {
      // local.properties is referenced by the
      // hash-pinned settings gradle (flutter.sdk
      // decides which SDK's flutter_tools gradle is
      // includeBuild-ed) but is gitignored and
      // machine/CI-written, so its content cannot
      // be hash-pinned. Its key universe is pinned
      // exact: every key present must be one of the
      // six the Flutter tool writes here, with no
      // duplicates, and flutter.sdk (the one key
      // settings reads) must be present. Optional
      // machine keys (cmake.dir and friends) may be
      // absent on another machine/CI; a NEW key may
      // not appear. Absent file (fresh checkout
      // before the Flutter tool runs) is handled:
      // nothing to pin, settings would refuse.
      // Round 19: the path VALUES are judged too —
      // flutter.sdk through the existing
      // _flutterRootAnchored place check (an
      // in-app-tree planted toolchain redirect
      // fails, env-exact included), sdk.dir /
      // cmake.dir against their recorded HOME /
      // repo-toolchain / CI shapes when present.
      // Decoded as java.util.Properties.load
      // decodes them, compared in memory, never
      // printed.
      final local = File('android/local.properties');
      if (local.existsSync()) {
        final keys = propertyKeys('android/local.properties');
        const pinned = {
          'sdk.dir',
          'flutter.sdk',
          'flutter.buildMode',
          'flutter.versionName',
          'flutter.versionCode',
          'cmake.dir',
        };
        expect(
          keys.toSet().length,
          keys.length,
          reason: 'android/local.properties duplicate keys',
        );
        expect(
          keys.toSet().difference(pinned),
          isEmpty,
          reason: 'android/local.properties unpinned keys',
        );
        expect(
          keys,
          contains('flutter.sdk'),
          reason: 'android/local.properties flutter.sdk',
        );
        // Round 19 value judgement. Bytes as
        // latin1 mirror Properties.load's
        // ISO-8859-1; only the three path values
        // are retained, and each assertion
        // actual is a boolean — no value is ever
        // printed.
        final parsed = _parseLocalProperties(
          String.fromCharCodes(local.readAsBytesSync()),
        );
        expect(
          parsed.keys.toSet().difference(pinned),
          isEmpty,
          reason: 'android/local.properties decoded keys',
        );
        expect(
          parsed.pathValues.containsKey('flutter.sdk'),
          isTrue,
          reason: 'android/local.properties flutter.sdk value',
        );
        expect(
          _flutterRootAnchored(parsed.pathValues['flutter.sdk']!),
          isTrue,
          reason: 'android/local.properties flutter.sdk anchored',
        );
        final sdkDir = parsed.pathValues['sdk.dir'];
        if (sdkDir != null) {
          expect(
            _sdkDirAnchored(sdkDir),
            isTrue,
            reason: 'android/local.properties sdk.dir anchored',
          );
        }
        final cmakeDir = parsed.pathValues['cmake.dir'];
        if (cmakeDir != null) {
          expect(
            _cmakeDirAnchored(cmakeDir),
            isTrue,
            reason: 'android/local.properties cmake.dir anchored',
          );
        }
      }
      // key.properties is read by the hash-pinned
      // app gradle for the release signing identity
      // and written by CI from secrets; absent on a
      // fork / local debug tree (handled: the gradle
      // falls back to debug signing). When present
      // its key set is exact — the four keys the
      // gradle reads, no duplicates, nothing else.
      final key = File('android/key.properties');
      if (key.existsSync()) {
        final keys = propertyKeys('android/key.properties');
        expect(
          keys.toSet().length,
          keys.length,
          reason: 'android/key.properties duplicate keys',
        );
        expect(keys.toSet(), {
          'storeFile',
          'storePassword',
          'keyAlias',
          'keyPassword',
        }, reason: 'android/key.properties key set');
      }
    });

    test('census: gradlew / gradlew.bat / '
        'gradle-wrapper.jar whole by SHA-256', () {
      // Wrapper properties were pinned whole round
      // 11 and the jar sits in the exact archive
      // set, but the scripts + jar that execute
      // before Gradle (and decide which distribution
      // the pinned properties describe) had no hash.
      // Whole-file exact; lengths beside the hashes.
      const pinned = <String, (int, String)>{
        'android/gradlew': (
          4971,
          'ec56c02543666d92d9ac5ae7fcc48f88ce4de0deb'
              '8b7f9b39928ca46f68c1b2b',
        ),
        'android/gradlew.bat': (
          2404,
          'c13c6e91b9a517783976de213d46398c661ea9e17'
              '651376d7301e839eaedcc62',
        ),
        'android/gradle/wrapper/gradle-wrapper.jar': (
          53636,
          '16caeaf66d57a0d1d2087fef6a97efa62de8da69a'
              'fa5b908f40db35afc4342da',
        ),
      };
      for (final e in pinned.entries) {
        final bytes = File(e.key).readAsBytesSync();
        expect(bytes.length, e.value.$1, reason: e.key);
        expect(sha256Hex(bytes), e.value.$2, reason: e.key);
      }
    });

    test('census: debug/profile queries + top-level '
        'meta-data absent', () {
      // File set exact (round 13), root/permissions/
      // components pinned, application absent
      // (round 12) — but a <queries> block or a
      // top-level <meta-data> in debug/profile
      // merged into those builds unread. Both are
      // absent today and pinned absent (with no
      // <application>, any meta-data there is
      // top-level). Comments stripped first.
      for (final rel in [
        'android/app/src/debug/AndroidManifest.xml',
        'android/app/src/profile/AndroidManifest.xml',
      ]) {
        final src = _src(rel)
            .replaceAll(RegExp(r'<!--.*?-->', dotAll: true), '');
        for (final tag in ['queries', 'meta-data']) {
          expect(
            RegExp('<$tag(?=[\\s>])').allMatches(src).length,
            0,
            reason: '$rel $tag',
          );
          expect(src.contains('</$tag>'), isFalse, reason: '$rel /$tag');
        }
      }
    });
  });
  group('2191 R2191-3 round 15 — debug/profile '
      'manifests whole, pubspec plugin surface', () {
    test('census: debug/profile manifests whole by '
        'SHA-256', () {
      // Rounds 12-14 pinned absence of application /
      // queries / meta-data in debug/profile, but
      // top-level permission-class elements
      // (<permission>, <permission-group>,
      // <permission-tree>, <instrumentation>,
      // <supports-screens>, <compatible-screens>)
      // were absent-pinned in the MAIN manifest
      // only and merged into debug/profile builds
      // unread. Both manifests whole by hash: any
      // element, attribute or comment byte breaks
      // it. They are identical today (378 bytes,
      // INTERNET only).
      const pinned = <String, (int, String)>{
        'android/app/src/debug/AndroidManifest.xml': (
          378,
          '30b0832ed8b92dfbd6ae2abfa939ccf26333d3760'
              '0056b1572bd4a397a18a74b',
        ),
        'android/app/src/profile/AndroidManifest.xml': (
          378,
          '30b0832ed8b92dfbd6ae2abfa939ccf26333d3760'
              '0056b1572bd4a397a18a74b',
        ),
      };
      for (final e in pinned.entries) {
        final bytes = File(e.key).readAsBytesSync();
        expect(bytes.length, e.value.$1, reason: e.key);
        expect(sha256Hex(bytes), e.value.$2, reason: e.key);
      }
    });

    test('census: pubspec.yaml dependency set exact '
        '(environment + dependencies + overrides + '
        'dev)', () {
      // A new Flutter plugin dependency merges
      // native code + a plugin manifest from the
      // pub cache through the settings plugin
      // loader with every gradle hash, manifest set
      // and native-tree census unchanged — the
      // repositories/plugins shape one layer out,
      // at the app root. The dependency-bearing
      // sections are pinned as an exact ordered
      // entry list: name + constraint verbatim,
      // nested spec lines (sdk/path/git/url/ref)
      // folded in, so a path/git/sdk redirect, a
      // flow-style entry, a quoted key, a duplicate
      // section/entry or an inline section value
      // all read as unpinned entries and break the
      // list. Version/assets/fonts stay unpinned
      // here (version is pinned by the build locks;
      // assets merge no code).
      const sections = {
        'environment',
        'dependencies',
        'dependency_overrides',
        'dev_dependencies',
      };
      final entries = <String>[];
      String? section;
      for (final raw in File('pubspec.yaml').readAsLinesSync()) {
        final line = raw.trimRight();
        final trimmed = line.trim();
        if (trimmed.isEmpty || trimmed.startsWith('#')) continue;
        final top = RegExp(r'^([A-Za-z_][A-Za-z0-9_-]*):(.*)$')
            .firstMatch(line);
        if (top != null) {
          section = sections.contains(top.group(1)) ? top.group(1) : null;
          if (section != null && top.group(2)!.trim().isNotEmpty) {
            entries.add('$section: <inline ${top.group(2)!.trim()}>');
          }
          continue;
        }
        if (section == null) continue;
        final indent = line.length - line.trimLeft().length;
        if (indent == 2) {
          entries.add('$section/$trimmed');
        } else if (entries.isEmpty) {
          entries.add('$section/<orphan $trimmed>');
        } else {
          entries[entries.length - 1] = '${entries.last} [$trimmed]';
        }
      }
      expect(entries, [
        'environment/sdk: ^3.13.5',
        'dependencies/flutter: [sdk: flutter]',
        'dependencies/flutter_localizations: [sdk: flutter]',
        'dependencies/flutter_svg: 2.3.0',
        'dependencies/intl: any',
        'dependencies/qr_flutter: 4.1.0',
        'dependencies/mobile_scanner: 7.1.3',
        'dependencies/pointycastle: 3.9.1',
        'dependencies/webview_flutter: ^4.14.1',
        'dependencies/yaml: 3.1.3',
        'dependency_overrides/vector_graphics_compiler: 1.3.0',
        'dev_dependencies/flutter_test: [sdk: flutter]',
        'dev_dependencies/flutter_lints: ^6.0.0',
      ]);
    });

    test('census: pubspec.lock package set exact '
        '(name/kind/source/version/sha/url)', () {
      // The lock is the resolution the build
      // actually compiles: a transitive plugin (or
      // a same-version package from another
      // source/url/sha) merges native code exactly
      // like a direct one. Pinned as the exact
      // ordered package set — name, dependency
      // kind, source, version, description
      // name/sha256/url — not a whole-file hash:
      // pub regenerates the lock on CI (header and
      // the sdks footer move with the CI Flutter
      // version), and a hash would false-fail on
      // that regeneration while the package set —
      // the reproducibility-relevant content —
      // must reproduce exactly. Any unparsed
      // structure inside packages: reads as an
      // unpinned entry and breaks the list.
      String unquote(String v) {
        final t = v.trim();
        return t.length >= 2 && t.startsWith('"') && t.endsWith('"')
            ? t.substring(1, t.length - 1)
            : t;
      }

      final entries = <String>[];
      var inPackages = false;
      Map<String, String>? fields;
      void flush() {
        if (fields == null) return;
        final f = fields!;
        entries.add(
          '${f['<name>']}|${f['dependency'] ?? '-'}|'
          '${f['source'] ?? '-'}|${f['version'] ?? '-'}|'
          '${f['description.name'] ?? f['description'] ?? '-'}|'
          '${f['description.sha256'] ?? '-'}|'
          '${f['description.url'] ?? '-'}',
        );
        fields = null;
      }

      for (final raw in File('pubspec.lock').readAsLinesSync()) {
        final line = raw.trimRight();
        if (line == 'packages:') {
          inPackages = true;
          continue;
        }
        if (RegExp(r'^[a-z]+:').hasMatch(line)) {
          flush();
          inPackages = false;
          continue;
        }
        if (!inPackages || line.trim().isEmpty || line.trim().startsWith('#')) {
          continue;
        }
        final pkg = RegExp(r'^  ([\w-]+):$').firstMatch(line);
        final field = RegExp(r'^    (\w+):\s*(.*)$').firstMatch(line);
        final sub = RegExp(r'^      (\w+):\s*(.*)$').firstMatch(line);
        if (pkg != null) {
          flush();
          fields = {'<name>': pkg.group(1)!};
        } else if (sub != null && fields != null) {
          fields!['description.${sub.group(1)}'] = unquote(sub.group(2)!);
        } else if (field != null && fields != null) {
          fields![field.group(1)!] = unquote(field.group(2)!);
        } else {
          flush();
          entries.add('<unparsed ${line.trim()}>');
        }
      }
      flush();
      expect(entries, [
        'args|transitive|hosted|2.7.0|args|d0481093c50b1da8910eb0bb301626d4d8eb7284aa739614d2b394ee09e3ea04|https://pub.dev',
        'async|transitive|hosted|2.13.1|async|e2eb0491ba5ddb6177742d2da23904574082139b07c1e33b8503b9f46f3e1a37|https://pub.dev',
        'boolean_selector|transitive|hosted|2.1.2|boolean_selector|8aab1771e1243a5063b8b0ff68042d67334e3feab9e95b9490f9a6ebf73b42ea|https://pub.dev',
        'characters|transitive|hosted|1.4.1|characters|faf38497bda5ead2a8c7615f4f7939df04333478bf32e4173fcb06d428b5716b|https://pub.dev',
        'clock|transitive|hosted|1.1.3|clock|e51d50bca3217c9a9fa2b41a30e4a38971133f5f9ec7a3d57bae095007f1d28e|https://pub.dev',
        'collection|transitive|hosted|1.19.1|collection|2f5709ae4d3d59dd8f7cd309b4e023046b57d8a6c82130785d2b0e5868084e76|https://pub.dev',
        'convert|transitive|hosted|3.1.2|convert|b30acd5944035672bc15c6b7a8b47d773e41e2f17de064350988c5d02adb1c68|https://pub.dev',
        'fake_async|transitive|hosted|1.3.3|fake_async|5368f224a74523e8d2e7399ea1638b37aecfca824a3cc4dfdf77bf1fa905ac44|https://pub.dev',
        'flutter|direct main|sdk|0.0.0|flutter|-|-',
        'flutter_lints|direct dev|hosted|6.0.0|flutter_lints|3105dc8492f6183fb076ccf1f351ac3d60564bff92e20bfc4af9cc1651f4e7e1|https://pub.dev',
        'flutter_localizations|direct main|sdk|0.0.0|flutter|-|-',
        'flutter_svg|direct main|hosted|2.3.0|flutter_svg|35882981abcbfb8c15b286f0cd690ff25bac12d95eff3e25ee207f37d4c42e7f|https://pub.dev',
        'flutter_test|direct dev|sdk|0.0.0|flutter|-|-',
        'flutter_web_plugins|transitive|sdk|0.0.0|flutter|-|-',
        'http|transitive|hosted|1.6.0|http|87721a4a50b19c7f1d49001e51409bddc46303966ce89a65af4f4e6004896412|https://pub.dev',
        'http_parser|transitive|hosted|4.1.2|http_parser|178d74305e7866013777bab2c3d8726205dc5a4dd935297175b19a23a2e66571|https://pub.dev',
        'intl|direct main|hosted|0.20.3|intl|1ca20c894b1717686a2319b8548763d812bc0aabdac580420a44c5178c57a867|https://pub.dev',
        'js|transitive|hosted|0.7.2|js|53385261521cc4a0c4658fd0ad07a7d14591cf8fc33abbceae306ddb974888dc|https://pub.dev',
        'leak_tracker|transitive|hosted|11.0.2|leak_tracker|33e2e26bdd85a0112ec15400c8cbffea70d0f9c3407491f672a2fad47915e2de|https://pub.dev',
        'leak_tracker_flutter_testing|transitive|hosted|3.0.10|leak_tracker_flutter_testing|1dbc140bb5a23c75ea9c4811222756104fbcd1a27173f0c34ca01e16bea473c1|https://pub.dev',
        'leak_tracker_testing|transitive|hosted|3.0.2|leak_tracker_testing|8d5a2d49f4a66b49744b23b018848400d23e54caf9463f4eb20df3eb8acb2eb1|https://pub.dev',
        'lints|transitive|hosted|6.1.0|lints|12f842a479589fea194fe5c5a3095abc7be0c1f2ddfa9a0e76aed1dbd26a87df|https://pub.dev',
        'matcher|transitive|hosted|0.12.20|matcher|31bd099b47c10cd1aeb55146a2d46ce0277630ecef3f7dae54ad7873f36696cd|https://pub.dev',
        'material_color_utilities|transitive|hosted|0.13.0|material_color_utilities|9c337007e82b1889149c82ed242ed1cb24a66044e30979c44912381e9be4c48b|https://pub.dev',
        'meta|transitive|hosted|1.18.3|meta|c82594181e3312f3d0695fc95aaaf7758d75b8d4ae2bbecf223b9fd5109a059d|https://pub.dev',
        'mobile_scanner|direct main|hosted|7.1.3|mobile_scanner|023a71afb4d7cfb5529d0f2636aa8b43db66257905b9486d702085989769c5f2|https://pub.dev',
        'path|transitive|hosted|1.9.1|path|75cca69d1490965be98c73ceaea117e8a04dd21217b37b292c9ddbec0d955bc5|https://pub.dev',
        'path_parsing|transitive|hosted|1.1.0|path_parsing|883402936929eac138ee0a45da5b0f2c80f89913e6dc3bf77eb65b84b409c6ca|https://pub.dev',
        'petitparser|transitive|hosted|7.0.2|petitparser|91bd59303e9f769f108f8df05e371341b15d59e995e6806aefab827b58336675|https://pub.dev',
        'plugin_platform_interface|transitive|hosted|2.1.8|plugin_platform_interface|4820fbfdb9478b1ebae27888254d445073732dae3d6ea81f0b7e06d5dedc3f02|https://pub.dev',
        'pointycastle|direct main|hosted|3.9.1|pointycastle|4be0097fcf3fd3e8449e53730c631200ebc7b88016acecab2b0da2f0149222fe|https://pub.dev',
        'qr|transitive|hosted|3.0.3|qr|2c0189dca64a3ab08dda7acd7911c89af2374f08eb4eaded3e8ef4609f3b9c8b|https://pub.dev',
        'qr_flutter|direct main|hosted|4.1.0|qr_flutter|5095f0fc6e3f71d08adef8feccc8cea4f12eec18a2e31c2e8d82cb6019f4b097|https://pub.dev',
        'sky_engine|transitive|sdk|0.0.0|flutter|-|-',
        'source_span|transitive|hosted|1.10.2|source_span|56a02f1f4cd1a2d96303c0144c93bd6d909eea6bee6bf5a0e0b685edbd4c47ab|https://pub.dev',
        'stack_trace|transitive|hosted|1.12.2|stack_trace|277654b3034d17ac6f9f1cb5595db011b1d5d41e8806866db28e0abaa101c490|https://pub.dev',
        'stream_channel|transitive|hosted|2.1.4|stream_channel|969e04c80b8bcdf826f8f16579c7b14d780458bd97f56d107d3950fdbeef059d|https://pub.dev',
        'string_scanner|transitive|hosted|1.4.1|string_scanner|921cd31725b72fe181906c6a94d987c78e3b98c2e205b397ea399d4054872b43|https://pub.dev',
        'term_glyph|transitive|hosted|1.2.2|term_glyph|7f554798625ea768a7518313e58f83891c7f5024f88e46e7182a4558850a4b8e|https://pub.dev',
        'test_api|transitive|hosted|0.7.12|test_api|2a122cbe059f8b610d3a5415f42e255b6c17b1f21eee1d960f31080237fb4f11|https://pub.dev',
        'typed_data|transitive|hosted|1.4.0|typed_data|f9049c039ebfeb4cf7a7104a675823cd72dba8297f264b6637062516699fa006|https://pub.dev',
        'vector_graphics|transitive|hosted|1.2.3|vector_graphics|9d0e3b9cb16542ad660daee871e726a10d13a93b7b5391677c3160e8f5e83935|https://pub.dev',
        'vector_graphics_codec|transitive|hosted|1.1.13|vector_graphics_codec|99fd9fbd34d9f9a32efd7b6a6aae14125d8237b10403b422a6a6dfeac2806146|https://pub.dev',
        'vector_graphics_compiler|direct overridden|hosted|1.3.0|vector_graphics_compiler|4dca4feb77dc3ec7f6e27e49c53241eb8217f55e4f9b12599a27f8903bca5682|https://pub.dev',
        'vector_math|transitive|hosted|2.4.0|vector_math|1d774bbdf6b72a0b12122fc1560c9c2d2a67db5a4a4cc2bd8a5c990ab20e3188|https://pub.dev',
        'vm_service|transitive|hosted|15.3.0|vm_service|5f37239c4851efcef929cea7824e76df7f2f0970aef85d66bbc430afa40e72f0|https://pub.dev',
        'web|transitive|hosted|1.1.1|web|868d88a33d8a87b18ffc05f9f030ba328ffefba92d6c127917a2ba740f9cfe4a|https://pub.dev',
        'webview_flutter|direct main|hosted|4.14.1|webview_flutter|d53e1ccf5516f25017e3c9d44c39034db352d20fa34fe200674270242c2c5111|https://pub.dev',
        'webview_flutter_android|transitive|hosted|4.14.1|webview_flutter_android|4de8b3d1ff4ebe1bdb42e68a5e4f809194a3cb0117a8f495f590004f00da3964|https://pub.dev',
        'webview_flutter_platform_interface|transitive|hosted|2.15.1|webview_flutter_platform_interface|1221c1b12f5278791042f2ec2841743784cf25c5a644e23d6680e5d718824f04|https://pub.dev',
        'webview_flutter_wkwebview|transitive|hosted|3.27.2|webview_flutter_wkwebview|acac45e0a8d7beb1d0805521f44842f406c46eb5a69410f53d935e3c62138afc|https://pub.dev',
        'xml|transitive|hosted|7.0.1|xml|67f0aff7be013d107995e9b75bf4e7f2c3ef2dfdb2c8e68024bba0a7fd5756a4|https://pub.dev',
        'yaml|direct main|hosted|3.1.3|yaml|b9da305ac7c39faa3f030eccd175340f968459dae4af175130b3fc47e40d76ce|https://pub.dev',
      ]);
    });

    test('census: GeneratedPluginRegistrant.java '
        'content exact (whole SHA-256)', () {
      // Pinned until now only as a member of the
      // exact .java file set, content unread: a
      // hand-added registerWith entry (or a plugin
      // the pubspec census somehow missed) merges
      // native code at engine start. Whole-file
      // exact; presence already required by the
      // .java set pin, and pub get regenerates the
      // identical file from the pinned package set.
      const rel =
          'android/app/src/main/java/io/flutter/plugins/'
          'GeneratedPluginRegistrant.java';
      final bytes = File(rel).readAsBytesSync();
      expect(bytes.length, 1045, reason: rel);
      expect(
        sha256Hex(bytes),
        '42be7667dcc07f07a6cd2d22e8c4496db0861e6bd'
        '2719f144ab44bab84246e85',
        reason: rel,
      );
    });

    test('census: .flutter-plugins-dependencies '
        'plugin set + full path shape exact when '
        'present (absent handled)', () {
      // Generated + gitignored: it carries machine
      // pub-cache absolute paths, a creation date
      // and the Flutter version, so a whole-file
      // hash cannot reproduce across machines/CI.
      // The plugin surface inside it is pinned
      // exact instead: root key set, platform key
      // set, per-platform plugin entries (name,
      // FULL path shape, native/dev/shared flags,
      // dependencies, entry key set) and the
      // dependency graph. Round 16: the path was
      // pinned by basename only, so a same-basename
      // directory under any prefix — the merge
      // pointer the settings plugin loader follows
      // — passed exact. The path shape is now the
      // normalized pub-cache suffix
      // /.pub-cache/hosted/pub.dev/<name>-<version>/
      // (absolute, trailing slash), cross-checked
      // against package_config.json's pubCache when
      // both generated files are present, so a
      // prefix swap in either file alone breaks.
      // Round 17: the prefix itself is anchored
      // (_pubCacheAnchored — $PUB_CACHE or exactly
      // $HOME/.pub-cache), so a consistent swap in
      // both files, or this file alone with
      // package_config absent, breaks too.
      // Absent (fresh checkout before pub get) is
      // handled: nothing merges from an absent
      // file, and pubspec + lock + registrant pins
      // above still bind the plugin set; flutter
      // test's implicit pub get regenerates it and
      // then this pin judges it.
      final file = File('.flutter-plugins-dependencies');
      if (!file.existsSync()) return;
      final decoded = jsonDecode(file.readAsStringSync());
      expect(decoded, isA<Map<String, dynamic>>());
      final root = decoded as Map<String, dynamic>;
      expect(root.keys.toSet(), {
        'info',
        'plugins',
        'dependencyGraph',
        'date_created',
        'version',
        'swift_package_manager_enabled',
      });
      expect(
        root['info'],
        'This is a generated file; do not edit or '
        'check into version control.',
      );
      expect(root['swift_package_manager_enabled'], {
        'ios': false,
        'macos': false,
      });
      final plugins = root['plugins'] as Map<String, dynamic>;
      expect(plugins.keys.toSet(), {
        'ios',
        'android',
        'macos',
        'linux',
        'windows',
        'web',
      });
      // Cross-check prefix: package_config's
      // pubCache (round-16 census below pins its
      // shape + semantic set).
      String? pubCachePath;
      final packageConfig = File('.dart_tool/package_config.json');
      if (packageConfig.existsSync()) {
        final config = jsonDecode(
          packageConfig.readAsStringSync(),
        ) as Map<String, dynamic>;
        pubCachePath = Uri.parse(config['pubCache'] as String).toFilePath();
      }
      String entryOf(String platform, Map<String, dynamic> e) {
        final path = e['path'] as String;
        final segments = path.split('/').where((s) => s.isNotEmpty).toList();
        final dir = segments.isEmpty ? '' : segments.last;
        final suffix = '/.pub-cache/hosted/pub.dev/$dir/';
        final shapeOk =
            path.startsWith('/') &&
            path.endsWith(suffix) &&
            segments.length >= 4 &&
            segments[segments.length - 4] == '.pub-cache' &&
            segments[segments.length - 3] == 'hosted' &&
            segments[segments.length - 2] == 'pub.dev' &&
            _pubCacheAnchored(
              '${path.substring(0, path.length - suffix.length)}'
              '/.pub-cache',
            ) &&
            (pubCachePath == null ||
                path == '$pubCachePath/hosted/pub.dev/$dir/');
        final shape = shapeOk
            ? '.pub-cache/hosted/pub.dev/$dir/'
            : 'unpinned/$path';
        final keys = (e.keys.toList()..sort()).join(',');
        final deps = (e['dependencies'] as List).join(',');
        return '${e['name']}|$shape|${e['native_build']}|'
            '${e['dev_dependency']}|'
            '${e['shared_darwin_source']}|$deps|$keys';
      }

      List<String> platform(String name) => [
        for (final e in plugins[name] as List)
          entryOf(name, e as Map<String, dynamic>),
      ]..sort();
      const darwinKeys =
          'dependencies,dev_dependency,name,'
          'native_build,path,shared_darwin_source';
      const androidKeys =
          'dependencies,dev_dependency,name,'
          'native_build,path';
      const scannerShape = '.pub-cache/hosted/pub.dev/mobile_scanner-7.1.3/';
      expect(platform('android'), [
        'mobile_scanner|$scannerShape|true|false|null||'
            '$androidKeys',
        'webview_flutter_android|'
            '.pub-cache/hosted/pub.dev/'
            'webview_flutter_android-4.14.1/'
            '|true|false|null||$androidKeys',
      ]);
      expect(platform('ios'), [
        'mobile_scanner|$scannerShape|true|false|true||'
            '$darwinKeys',
        'webview_flutter_wkwebview|'
            '.pub-cache/hosted/pub.dev/'
            'webview_flutter_wkwebview-3.27.2/'
            '|true|false|true||$darwinKeys',
      ]);
      expect(platform('macos'), platform('ios'));
      expect(platform('linux'), isEmpty);
      expect(platform('windows'), isEmpty);
      expect(platform('web'), [
        'mobile_scanner|$scannerShape|null|false|null||'
            'dependencies,dev_dependency,name,path',
      ]);
      expect(
        [
          for (final e in root['dependencyGraph'] as List)
            '${(e as Map)['name']}>'
                '${(e['dependencies'] as List).join(',')}>'
                '${(e.keys.toList()..sort()).join(',')}',
        ],
        [
          'mobile_scanner>>dependencies,name',
          'webview_flutter>webview_flutter_android,'
              'webview_flutter_wkwebview>'
              'dependencies,name',
          'webview_flutter_android>>dependencies,name',
          'webview_flutter_wkwebview>>dependencies,name',
        ],
      );
    });
  });

  group('2191 R2191-3 round 16/17 — overrides '
      'absent, pubspec surface, package_config set '
      '+ prefix anchors', () {
    test('census: pubspec_overrides.yaml absent; '
        'pubspec top-level + flutter section exact '
        '(workspace/resolution/assets/fonts)', () {
      // Pub reads pubspec_overrides.yaml at the app
      // root as dependency overrides without
      // touching pubspec.yaml: an override
      // redirecting a plugin to a path/git copy
      // merges native code + a plugin manifest
      // with the round-15 pubspec/lock sets exact
      // until a pub get rewrites the lock (census-
      // vs-pub-get order is a build-lane fact).
      // Absent-pinned, both spellings.
      expect(File('pubspec_overrides.yaml').existsSync(), isFalse);
      expect(File('pubspec_overrides.yml').existsSync(), isFalse);
      // The round-15 parser read only the four
      // dependency-bearing sections: top-level
      // workspace:/resolution: and the whole
      // flutter: section (assets/fonts/generate/
      // plugin declaration) read as SAME, and an
      // added asset entry merges bundled files
      // (geo data, Psiphon entries, Cloudflare
      // scripts live there). Pinned exact: every
      // top-level key in order with its inline
      // value (a workspace/resolution/extra/
      // duplicate section, an inline flutter:
      // value, or a quoted/flow top key — the
      // last reads as an unparsed indent-0 line —
      // breaks the list), then every flutter:
      // line with its indent (uses-material-design,
      // generate, the asset list, the font family
      // + files + weights). Dependency-section
      // bodies stay pinned by the round-15 list.
      final entries = <String>[];
      String? section;
      for (final raw in File('pubspec.yaml').readAsLinesSync()) {
        final line = raw.trimRight();
        final trimmed = line.trim();
        if (trimmed.isEmpty || trimmed.startsWith('#')) continue;
        final top = RegExp(r'^([A-Za-z_][A-Za-z0-9_-]*):(.*)$')
            .firstMatch(line);
        if (top != null) {
          section = top.group(1);
          entries.add('top/$section: ${top.group(2)!.trim()}');
          continue;
        }
        final indent = line.length - line.trimLeft().length;
        if (indent == 0) {
          entries.add('<unparsed $trimmed>');
        } else if (section == 'flutter') {
          entries.add('flutter/$indent/$trimmed');
        }
      }
      expect(entries, [
        'top/name: firefox_vpn',
        'top/description: "Cross-platform shell for the Go VPN core"',
        'top/publish_to: \'none\'',
        'top/version: 2.2.0+2192',
        'top/environment: ',
        'top/dependencies: ',
        'top/dependency_overrides: ',
        'top/dev_dependencies: ',
        'top/flutter: ',
        'flutter/2/uses-material-design: true',
        'flutter/2/generate: true',
        'flutter/2/assets:',
        'flutter/4/- assets/logo.png',
        'flutter/4/- assets/tray/',
        'flutter/4/- assets/backdrop/',
        'flutter/4/- assets/flags/',
        'flutter/4/- assets/geo/',
        'flutter/4/- assets/mozilla-geo/',
        'flutter/4/- assets/licenses/',
        'flutter/4/- assets/psiphon/',
        'flutter/4/- assets/geoip/',
        'flutter/4/- assets/cloudflare/',
        'flutter/2/fonts:',
        'flutter/4/- family: Vazirmatn',
        'flutter/6/fonts:',
        'flutter/8/- asset: assets/fonts/Vazirmatn-Regular.ttf',
        'flutter/8/- asset: assets/fonts/Vazirmatn-Medium.ttf',
        'flutter/10/weight: 500',
        'flutter/8/- asset: assets/fonts/Vazirmatn-SemiBold.ttf',
        'flutter/10/weight: 600',
        'flutter/8/- asset: assets/fonts/Vazirmatn-Bold.ttf',
        'flutter/10/weight: 700',
      ]);
    });

    test('census: .dart_tool/package_config.json '
        'semantic set exact when present (absent '
        'handled)', () {
      // The generated resolution surface was unread:
      // a same-basename package directory under any
      // prefix resolves exactly like the pub-cache
      // copy, and the lock set catches it only
      // after a pub get rewrites the lock. Pinned
      // semantic, not whole-file: root key set,
      // configVersion/generator exact, pubCache /
      // flutterRoot anchored (round 17: file URI
      // ending /.pub-cache resp. /flutter AND the
      // prefix anchored to the environment —
      // $PUB_CACHE / $HOME/.pub-cache resp.
      // $FLUTTER_ROOT / $HOME toolchain suffix /
      // CI runner toolcache — so a consistent
      // prefix swap in both generated files
      // breaks), and
      // the exact sorted 54-package set (name,
      // resolution class + suffix under the
      // pubCache / flutterRoot / app root,
      // packageUri, languageVersion — hosted exact,
      // SDK/root shape-only because they move with
      // the CI Flutter version; generator/flutter
      // versions likewise shape-only). A path/git
      // redirect, an extra/missing/duplicate
      // package, an extra entry key, or a prefix
      // swap outside the pub-cache/flutter shapes
      // reads as an unpinned entry and breaks the
      // set. Absent (fresh checkout before pub
      // get) handled as the plugins-deps pin:
      // flutter test's implicit pub get regenerates
      // it and then this pin judges it.
      final file = File('.dart_tool/package_config.json');
      if (!file.existsSync()) return;
      final decoded = jsonDecode(file.readAsStringSync());
      expect(decoded, isA<Map<String, dynamic>>());
      final root = decoded as Map<String, dynamic>;
      expect(root.keys.toSet(), {
        'configVersion',
        'packages',
        'generator',
        'generatorVersion',
        'flutterRoot',
        'flutterVersion',
        'pubCache',
      });
      expect(root['configVersion'], 2);
      expect(root['generator'], 'pub');
      final versionShape = RegExp(r'^\d+\.\d+\.\d+$');
      expect(
        versionShape.hasMatch(root['generatorVersion'] as String),
        isTrue,
        reason: 'generatorVersion shape',
      );
      expect(
        versionShape.hasMatch(root['flutterVersion'] as String),
        isTrue,
        reason: 'flutterVersion shape',
      );
      final pubCache = root['pubCache'] as String;
      final flutterRoot = root['flutterRoot'] as String;
      expect(
        pubCache.startsWith('file://') &&
            pubCache.endsWith('/.pub-cache') &&
            _pubCacheAnchored(Uri.parse(pubCache).toFilePath()),
        isTrue,
        reason: 'pubCache anchored',
      );
      expect(
        flutterRoot.startsWith('file://') &&
            flutterRoot.endsWith('/flutter') &&
            _flutterRootAnchored(Uri.parse(flutterRoot).toFilePath()),
        isTrue,
        reason: 'flutterRoot anchored',
      );
      final languageShape = RegExp(r'^\d+\.\d+$');
      final entries = <String>[];
      for (final e in root['packages'] as List) {
        final pkg = e as Map<String, dynamic>;
        expect(pkg.keys.toSet(), {
          'name',
          'rootUri',
          'packageUri',
          'languageVersion',
        }, reason: '${pkg['name']} entry keys');
        final rootUri = pkg['rootUri'] as String;
        final String cls;
        if (rootUri.startsWith('$pubCache/hosted/pub.dev/')) {
          cls = 'hosted/${rootUri.substring(pubCache.length + 16)}';
        } else if (rootUri.startsWith('$flutterRoot/')) {
          cls = 'sdk/${rootUri.substring(flutterRoot.length + 1)}';
        } else if (rootUri == '../') {
          cls = 'root';
        } else {
          cls = 'other/$rootUri';
        }
        final language = pkg['languageVersion'] as String;
        final languagePin = cls.startsWith('hosted/')
            ? language
            : (languageShape.hasMatch(language)
                  ? 'shape'
                  : 'unpinned/$language');
        entries.add(
          '${pkg['name']}|$cls|${pkg['packageUri']}|'
          '$languagePin',
        );
      }
      entries.sort();
      expect(entries, [
        'args|hosted/args-2.7.0|lib/|3.3',
        'async|hosted/async-2.13.1|lib/|3.4',
        'boolean_selector|hosted/boolean_selector-2.1.2|lib/|3.1',
        'characters|hosted/characters-1.4.1|lib/|3.4',
        'clock|hosted/clock-1.1.3|lib/|3.4',
        'collection|hosted/collection-1.19.1|lib/|3.4',
        'convert|hosted/convert-3.1.2|lib/|3.4',
        'fake_async|hosted/fake_async-1.3.3|lib/|3.3',
        'firefox_vpn|root|lib/|shape',
        'flutter_lints|hosted/flutter_lints-6.0.0|lib/|3.8',
        'flutter_localizations|sdk/packages/flutter_localizations|lib/|shape',
        'flutter_svg|hosted/flutter_svg-2.3.0|lib/|3.9',
        'flutter_test|sdk/packages/flutter_test|lib/|shape',
        'flutter_web_plugins|sdk/packages/flutter_web_plugins|lib/|shape',
        'flutter|sdk/packages/flutter|lib/|shape',
        'http_parser|hosted/http_parser-4.1.2|lib/|3.4',
        'http|hosted/http-1.6.0|lib/|3.4',
        'intl|hosted/intl-0.20.3|lib/|3.9',
        'js|hosted/js-0.7.2|lib/|3.7',
        'leak_tracker_flutter_testing|hosted/leak_tracker_flutter_testing-3.0.10|lib/|3.2',
        'leak_tracker_testing|hosted/leak_tracker_testing-3.0.2|lib/|3.2',
        'leak_tracker|hosted/leak_tracker-11.0.2|lib/|3.2',
        'lints|hosted/lints-6.1.0|lib/|3.8',
        'matcher|hosted/matcher-0.12.20|lib/|3.10',
        'material_color_utilities|hosted/material_color_utilities-0.13.0|lib/|3.5',
        'meta|hosted/meta-1.18.3|lib/|3.5',
        'mobile_scanner|hosted/mobile_scanner-7.1.3|lib/|3.7',
        'path_parsing|hosted/path_parsing-1.1.0|lib/|3.3',
        'path|hosted/path-1.9.1|lib/|3.4',
        'petitparser|hosted/petitparser-7.0.2|lib/|3.8',
        'plugin_platform_interface|hosted/plugin_platform_interface-2.1.8|lib/|3.0',
        'pointycastle|hosted/pointycastle-3.9.1|lib/|3.2',
        'qr_flutter|hosted/qr_flutter-4.1.0|lib/|2.19',
        'qr|hosted/qr-3.0.3|lib/|3.4',
        'sky_engine|sdk/bin/cache/pkg/sky_engine|lib/|shape',
        'source_span|hosted/source_span-1.10.2|lib/|3.1',
        'stack_trace|hosted/stack_trace-1.12.2|lib/|3.4',
        'stream_channel|hosted/stream_channel-2.1.4|lib/|3.3',
        'string_scanner|hosted/string_scanner-1.4.1|lib/|3.1',
        'term_glyph|hosted/term_glyph-1.2.2|lib/|3.1',
        'test_api|hosted/test_api-0.7.12|lib/|3.10',
        'typed_data|hosted/typed_data-1.4.0|lib/|3.5',
        'vector_graphics_codec|hosted/vector_graphics_codec-1.1.13|lib/|3.4',
        'vector_graphics_compiler|hosted/vector_graphics_compiler-1.3.0|lib/|3.10',
        'vector_graphics|hosted/vector_graphics-1.2.3|lib/|3.10',
        'vector_math|hosted/vector_math-2.4.0|lib/|3.10',
        'vm_service|hosted/vm_service-15.3.0|lib/|3.5',
        'webview_flutter_android|hosted/webview_flutter_android-4.14.1|lib/|3.12',
        'webview_flutter_platform_interface|hosted/webview_flutter_platform_interface-2.15.1|lib/|3.9',
        'webview_flutter_wkwebview|hosted/webview_flutter_wkwebview-3.27.2|lib/|3.13',
        'webview_flutter|hosted/webview_flutter-4.14.1|lib/|3.10',
        'web|hosted/web-1.1.1|lib/|3.4',
        'xml|hosted/xml-7.0.1|lib/|3.11',
        'yaml|hosted/yaml-3.1.3|lib/|3.4',
      ]);
    });
  });
  group('2191 R2191-1/R2191-3 round 18 — unreadable '
      'boolean-free judges, flutterRoot place anchor', () {
    test('unreadable identity acts regardless of the '
        'vpnTransportUp catch-default at every judge', () {
      // The predicate every judge-before-acting
      // point reads through (run-start abort,
      // per-probe cancel, begin refusal,
      // restore-wait disconnect):
      // the marker alone fails the sample, so a
      // persistent ConnectivityManager failure
      // beside a foreign TUN (boolean false,
      // identity unreadable, both stable) aborts /
      // cancels / vetoes instead of baselining
      // proven no-transport.
      expect(
        flat,
        contains(
          'bool _labSampleFailed(XrayState sample) => '
          'sample.xrayUserStopSeq < 0 || '
          'sample.labUserStopSeq < 0 || '
          'sample.awgUserStopSeq < 0 || '
          "sample.vpnTransportIdentity == 'unreadable';",
        ),
      );
      // Judge-site census exact (definition +
      // sampler retry + every acting point): a
      // new acting point must ride the predicate
      // and move this count deliberately.
      // PIN UPDATED by build 2192: 24->8, then
      // adversarial 8->9, then PIN UPDATED 2192
      // (adversarial r5) 9->10 — the borrow/
      // post-borrow/restore/pre/post-dial and
      // in-check prep/judge/settle/fetch/teardown
      // judges are gone with the borrow; the
      // check's head re-validation judge and its
      // post-fetch transport-sample judge are
      // added. Remaining, exact: definition +
      // sampler retry + per-probe cancel + begin
      // refusal (unreadable fail-closed at begin,
      // before the phase opens) + check-head
      // refusal + check post-fetch refusal +
      // run-start abort x3 (preMarker/firstRead/
      // atStart) + restore-wait disconnect = 10.
      expect(_count(flat, '_labSampleFailed('), 10);
      // Begin's unreadable leg, fail-closed and
      // before the phase opens:
      final begin = _region(
        controller,
        'Future<bool> beginRealPathPhase()',
        'Future<void> endRealPathPhase()',
      );
      expect(
        begin,
        contains(
          'final sample = await _labStateSample(); '
          'if (_labSampleFailed(sample)) { '
          '_labRealPhaseRefused = true; ',
        ),
      );
      _before(begin, '_labSampleFailed(sample)', '_labRealPhaseOpen = true;');
      // The three named judges, boolean-free:
      // run-start abort leg, per-probe identity
      // leg, caveat gate.
      expect(
        flat,
        contains(
          'externalActiveBefore != externalBefore || '
          "atStart.vpnTransportIdentity == 'unreadable' ||",
        ),
      );
      expect(
        flat,
        contains(
          'final transportIdentityChanged = '
          'sample.vpnTransportIdentity != '
          '_labTransportIdentityAtRunStart || '
          "sample.vpnTransportIdentity == 'unreadable';",
        ),
      );
      expect(
        flat,
        contains(
          'if (atStart.vpnTransportUp || '
          "atStart.vpnTransportIdentity == 'unreadable') {",
        ),
      );
      // Census: exactly the four boolean-free
      // unreadable legs (predicate, abort,
      // per-probe, caveat), and the ONLY remaining
      // vpnTransportUp && legs are the four
      // foreign legs (foreign requires transport
      // up; its unreadable case is judged by the
      // paired sample-failed leg at each site).
      // Re-gating any judge on the boolean moves
      // either count.
      // PIN UPDATED by build 2192: 1->2 (begin's
      // inline foreign refusal beside the sweep
      // helper), then adversarial 2->3 — the
      // check-head foreign leg, paired in the
      // same if with _labSampleFailed(phaseSample)
      // like begin pairs its sample-failed
      // refusal above — then PIN UPDATED 2192
      // (adversarial r5) 3->4, the check post-fetch
      // foreign leg paired with
      // _labSampleFailed(postSample),
      // refusal above, so unreadable still
      // refuses at both regardless of the boolean.
      expect(_count(flat, "== 'unreadable'"), 4);
      expect(_count(flat, 'vpnTransportUp &&'), 4);
      expect(flat, contains('sample.vpnTransportUp && !sample.running &&'));
      expect(
        flat,
        contains('phaseSample.vpnTransportUp && !phaseSample.running &&'),
      );
      // PIN UPDATED 2192 (adversarial r5): post-fetch leg.
      expect(
        flat,
        contains('postSample.vpnTransportUp && !postSample.running &&'),
      );
      expect(
        begin,
        contains(
          'if (sample.vpnTransportUp && '
          '!sample.running && '
          '!sample.bridgeRunning) {',
        ),
      );
    });

    test('census: flutterRoot anchor is a place — '
        'repo-relative toolchain + exact HOME shapes '
        '+ single version-shaped toolcache segment; '
        'in-app-tree toolchain never anchors', () {
      final cwd = _normPath(Directory.current.path);
      bool inTree(String p) => p == cwd || p.startsWith('$cwd/');
      // Planted in-app-tree toolchain: never
      // anchors, whatever the environment says —
      // env-exact planted in-tree included.
      for (final planted in [
        '$cwd/toolchain/flutter',
        '$cwd/flutter',
        '$cwd/src2/app/toolchain/flutter',
      ]) {
        expect(_flutterRootAnchored(planted), isFalse, reason: planted);
        expect(
          _flutterRootAnchoredIn(planted, envRoot: planted),
          isFalse,
          reason: planted,
        );
      }
      // Wrapper leg: the environment the test
      // actually runs in anchors its own root
      // (the flutter tool sets FLUTTER_ROOT).
      final env = _envPath('FLUTTER_ROOT');
      if (env != null) {
        expect(_flutterRootAnchored(env), inTree(env) ? isFalse : isTrue);
      }
      // Every other leg through the pure core
      // with a synthetic environment, so no leg
      // hides behind the env-exact early return.
      bool anchored(String path) => _flutterRootAnchoredIn(
        path,
        home: '/home/tester',
        toolCache: '/runner/toolcache',
      );
      // Repo-relative ../../toolchain/flutter from
      // the app cwd — today's local shape.
      final parts = cwd.split('/');
      final repoToolchain =
          '${parts.sublist(0, parts.length - 2).join('/')}'
          '/toolchain/flutter';
      expect(anchored(repoToolchain), isTrue);
      // Exact HOME shapes only; any-depth/any-name
      // toolchain under HOME no longer anchors
      // (the round-17 .+ suffix).
      expect(anchored('/home/tester/flutter'), isTrue);
      expect(anchored('/home/tester/toolchain/flutter'), isTrue);
      for (final planted in [
        '/home/tester/planted/deep/toolchain/flutter',
        '/home/tester/a/b/c/toolchain/flutter',
        '/home/tester/workspace/other/toolchain/flutter',
        '/home/tester/workspace/ember-app/toolchain/flutter',
      ]) {
        if (planted != repoToolchain) {
          expect(anchored(planted), isFalse, reason: planted);
        }
      }
      // Env-exact: only that exact root.
      expect(
        _flutterRootAnchoredIn(
          '/ci/flutter',
          envRoot: '/ci/flutter',
          home: '/home/tester',
        ),
        isTrue,
      );
      expect(
        _flutterRootAnchoredIn(
          '/home/tester/flutter',
          envRoot: '/ci/flutter',
          home: '/home/tester',
        ),
        isFalse,
      );
      // Toolcache: single version-shaped segment,
      // both spellings.
      for (final root in ['/opt/hostedtoolcache', '/runner/toolcache']) {
        expect(anchored('$root/flutter/3.35.4/flutter'), isTrue);
        expect(anchored('$root/flutter/stable-3.35.4-x64/flutter'), isTrue);
        for (final bad in [
          '$root/flutter/anything/flutter',
          '$root/flutter/3.35.4/x64/flutter',
          '$root/flutter/a/b/c/flutter',
          '$root/flutter/flutter',
        ]) {
          expect(anchored(bad), isFalse, reason: bad);
        }
      }
      expect(anchored('/attacker/flutter'), isFalse);
      expect(anchored('/attacker/toolchain/flutter'), isFalse);
    });
  });
  group('2191 R2191-3 round 19 — local.properties '
      'path values anchored', () {
    test('census: flutter.sdk / sdk.dir / cmake.dir '
        'values are places — in-app-tree planted '
        'toolchain redirect fails however spelled; '
        'HOME / repo-toolchain / CI shapes anchor', () {
      final cwd = _normPath(Directory.current.path);
      final toolchain = _repoToolchainDir()!;
      // The round-19 bypass shape, dummy values:
      // flutter.sdk redirected to a planted
      // toolchain inside the app tree — the exact
      // place round 18 banned in package_config —
      // fails the existing place check, plain,
      // unicode-escaped, and continuation-spelled
      // (decoded as Properties.load decodes,
      // judged as the decoded place).
      final plantedFlutter = '$cwd/toolchain/flutter';
      for (final content in [
        'flutter.sdk=$plantedFlutter\n',
        'flutter.sdk=${plantedFlutter.replaceAll('/', r'\u002f')}\n',
        'flutter.sdk=$cwd/toolchain/\\\n  flutter\n',
        'flutter.sdk : $plantedFlutter\n',
        'flutter.sdk $plantedFlutter\n',
      ]) {
        final parsed = _parseLocalProperties(content);
        expect(parsed.keys, ['flutter.sdk']);
        expect(
          _flutterRootAnchored(parsed.pathValues['flutter.sdk']!),
          isFalse,
          reason: 'planted flutter.sdk redirect',
        );
      }
      // Last-wins is judged, as Gradle sees it: a
      // clean first value shadowed by a planted
      // second value fails (the round-14 census
      // also bans the duplicate outright).
      final shadowed = _parseLocalProperties(
        'flutter.sdk=$toolchain/flutter\n'
        'flutter.sdk=$plantedFlutter\n',
      );
      expect(
        _flutterRootAnchored(shadowed.pathValues['flutter.sdk']!),
        isFalse,
        reason: 'shadowed flutter.sdk redirect',
      );
      // The recorded flutter.sdk places anchor:
      // repo toolchain (today), exact HOME.
      expect(
        _flutterRootAnchoredIn('$toolchain/flutter', home: '/home/tester'),
        isTrue,
      );
      expect(
        _flutterRootAnchoredIn(
          '/home/tester/toolchain/flutter',
          home: '/home/tester',
        ),
        isTrue,
      );
      // sdk.dir matrix through the pure core with
      // a synthetic environment, so no leg hides
      // behind env-exact. Recorded shapes anchor:
      // env-exact, repo toolchain (today), exact
      // HOME, CI runner.
      bool sdkAnchored(String path) => _sdkDirAnchoredIn(
        path,
        envRoots: ['/ci/android-sdk', null],
        home: '/home/tester',
      );
      for (final good in [
        '/ci/android-sdk',
        '$toolchain/android-sdk',
        '$toolchain/android/sdk',
        '/home/tester/Android/Sdk',
        '/home/tester/Library/Android/sdk',
        '/home/tester/AppData/Local/Android/Sdk',
        '/home/tester/android-sdk',
        '/home/tester/toolchain/android-sdk',
        '/usr/local/lib/android/sdk',
        '/opt/android-sdk',
        'C:/Android/android-sdk',
      ]) {
        expect(sdkAnchored(good), isTrue, reason: good);
      }
      for (final bad in [
        '$cwd/toolchain/android-sdk',
        '$cwd/android-sdk',
        '/attacker/android-sdk',
        '/home/tester/planted/android-sdk',
        '/home/tester/workspace/other/toolchain/android-sdk',
        'toolchain/android-sdk',
        '../toolchain/android-sdk',
        '$toolchain/../src2/app/toolchain/android-sdk',
        '/usr/local/lib/android/sdk/extra',
      ]) {
        expect(sdkAnchored(bad), isFalse, reason: bad);
      }
      // Env-exact planted in-tree still fails.
      expect(
        _sdkDirAnchoredIn(
          '$cwd/android-sdk',
          envRoots: ['$cwd/android-sdk'],
          home: '/home/tester',
        ),
        isFalse,
      );
      // cmake.dir matrix, same discipline.
      // Recorded shapes anchor: env-exact, system
      // prefix (today), repo toolchain, cmake
      // under an anchored SDK, exact HOME, CI
      // toolcache single version segment.
      bool cmakeAnchored(String path) => _cmakeDirAnchoredIn(
        path,
        envRoot: '/ci/cmake',
        home: '/home/tester',
        toolCache: '/runner/toolcache',
      );
      for (final good in [
        '/ci/cmake',
        '/usr',
        '/usr/local',
        '$toolchain/cmake',
        '$toolchain/android-sdk/cmake/3.22.1',
        '/home/tester/toolchain/cmake',
        '/home/tester/Android/Sdk/cmake/3.22.1',
        '/home/tester/AppData/Local/Android/Sdk/cmake/3.31.6',
        '/usr/local/lib/android/sdk/cmake/3.22.1',
        '/runner/toolcache/cmake/3.31.6',
        '/runner/toolcache/cmake/3.31.6/x64',
        '/opt/hostedtoolcache/cmake/3.31.6',
        'C:/Program Files/CMake',
      ]) {
        expect(cmakeAnchored(good), isTrue, reason: good);
      }
      for (final bad in [
        '$cwd/toolchain/cmake',
        '$cwd/android-sdk/cmake/3.22.1',
        '/attacker/cmake',
        '/home/tester/planted/cmake',
        '/home/tester/Android/Sdk/cmake/anything',
        '/home/tester/Android/Sdk/cmake/3.22.1/extra',
        '/runner/toolcache/cmake/anything',
        '/runner/toolcache/cmake/3.31.6/x64/extra',
        'cmake',
        '../toolchain/cmake',
        '/usr/bin',
      ]) {
        expect(cmakeAnchored(bad), isFalse, reason: bad);
      }
      expect(
        _cmakeDirAnchoredIn(
          '$cwd/cmake',
          envRoot: '$cwd/cmake',
          home: '/home/tester',
        ),
        isFalse,
      );
      // Parser shapes: comments/blanks skipped,
      // only the three path values retained,
      // other values dropped, escaped separator
      // in a Windows drive value decoded, and a
      // malformed unicode escape refused (the
      // gradle reader throws on it too).
      final parsed = _parseLocalProperties(
        '# comment\n'
        '! comment\n'
        '\n'
        'flutter.buildMode=release\n'
        r'sdk.dir=C\:/Android/android-sdk'
        '\n'
        'cmake.dir=/usr\n',
      );
      expect(parsed.keys, ['flutter.buildMode', 'sdk.dir', 'cmake.dir']);
      expect(parsed.pathValues.keys.toSet(), {'sdk.dir', 'cmake.dir'});
      expect(sdkAnchored(parsed.pathValues['sdk.dir']!), isTrue);
      expect(cmakeAnchored(parsed.pathValues['cmake.dir']!), isTrue);
      expect(
        () => _parseLocalProperties(r'flutter.sdk=/x\u00zz'),
        throwsFormatException,
      );
    });
  });
}
