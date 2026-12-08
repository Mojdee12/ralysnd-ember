/// Build 2175 (component 5): the CONTROL validators — a Dart port of
/// the donor's `CfValidators` (scanner/engines/cfnet/
/// CfValidators.kt), rewritten on dart:io HttpClient (the donor's are
/// OkHttp-bound and Xray-model-bound; Ember's config model is Dart).
///
/// A validator proves ONE strategy for ONE stage with real I/O and
/// classifies its own failure from the wire phase — never by parsing
/// an exception message. The DATA validators are injected by the
/// caller (a throwaway-core measure, e.g. the DPI lab's): this file
/// owns the classification, not the core driving.
///
/// Build 2176: the ACCOUNT validator now matches the donor's proof
/// (`success:true` + bearer `result.status == "active"`, then the
/// account-list request `addAccount` needs; both auth schemes when
/// the scheme was never proven) and the HTTP classification is the
/// donor's `FailureClassifier.authOrApi` verbatim (incl. error 1015 /
/// 971 rate limits and the full auth-code list).
///
/// Deliberately weaker than the donor (build 2176 log, named
/// deferred items): IDENTITY proves reachability only (the donor
/// registers a real throwaway WARP identity, verifies it, deletes
/// it — CFNET-IDENTITY-FULL); DEPLOY checks the subdomain only (the
/// donor uploads a nonce worker and reads it back —
/// CFNET-DEPLOY-FULL); CONFIG parses the supplied config JSON (the
/// donor fetches the panel subscription — CFNET-CONFIG-SUB). All
/// three create real account-side effects during diagnosis and need
/// device proof before they land.
library;

import 'dart:convert';
import 'dart:io';

import '../cloudflare/cloud_account.dart';
import '../cloudflare/cloud_auth.dart';
import '../cloudflare/cloudflare_http.dart';
import 'cf_model.dart';
import 'strategy_engine.dart' show EngineContext;

/// What a validator needs beyond the strategy: the account (for the
/// ACCOUNT/DEPLOY stages), the relay base (for the IDENTITY relay
/// carrier), and the config text (for CONFIG/DATA).
class ValidatorInputs {
  const ValidatorInputs({
    this.account,
    this.relayBase,
    this.configJson,
    this.hasIpv6Route = false,
    this.xhttpTransport = false,
  });

  final CloudAccount? account;
  final String? relayBase;
  final String? configJson;
  final bool hasIpv6Route;
  final bool xhttpTransport;
}

/// Cloudflare's own error codes from a response body, if it is a
/// JSON object with an `errors` array (donor
/// `FailureClassifier.cfErrorsOf`, cap 6).
List<int> _cfErrorCodes(String body) {
  try {
    final parsed = jsonDecode(body);
    if (parsed is Map<String, dynamic>) {
      final errors = parsed['errors'];
      if (errors is List) {
        final out = <int>[];
        for (final e in errors) {
          if (e is Map<String, dynamic>) {
            final code = (e['code'] as num?)?.toInt();
            if (code != null && code > 0) out.add(code);
            if (out.length >= 6) break;
          }
        }
        return out;
      }
    }
  } catch (_) {}
  return const [];
}

/// Donor `FailureClassifier.authOrApi`, verbatim.
///
/// A 401/403 is a CREDENTIAL failure only when it carries
/// Cloudflare's own error codes. A bare 403 is what a WAF rule, a
/// "1020 access denied" page for this route's exit address or a
/// captive portal returns, and blaming the user's token for that sent
/// people to re-create a token that was fine — it is
/// [FailureClass.httpBlocked], a property of the route.
FailureClass _classifyHttpStatus(int status, String body) {
  final codes = _cfErrorCodes(body);
  if (status == 429 || codes.contains(1015) || codes.contains(971)) {
    return FailureClass.rateLimited;
  }
  const authCodes = {1000, 9103, 9106, 9107, 6003, 6111, 9109, 10000};
  if (codes.any(authCodes.contains)) return FailureClass.authFailure;
  if (status == 401 || status == 403) {
    return codes.isEmpty ? FailureClass.httpBlocked : FailureClass.authFailure;
  }
  return FailureClass.apiFailure;
}

/// Donor `CfValidation.api`: a 2xx whose body says `success:true`.
bool _cfApiOk(int status, String body) {
  if (status < 200 || status >= 300) return false;
  try {
    final parsed = jsonDecode(body);
    if (parsed is Map<String, dynamic>) return parsed['success'] == true;
  } catch (_) {}
  return false;
}

/// Donor `CfValidation.account`: `api` plus, for a bearer token, a
/// `result.status` of `active`.
bool _cfAccountOk(int status, String body, bool bearer) {
  if (!_cfApiOk(status, body)) return false;
  if (!bearer) return true;
  try {
    final parsed = jsonDecode(body);
    if (parsed is Map<String, dynamic>) {
      final result = parsed['result'];
      if (result is Map<String, dynamic>) {
        return result['status'] == 'active';
      }
    }
  } catch (_) {}
  return false;
}

/// Donor `CfValidation.accounts`: `api` plus a non-empty `result`
/// array.
bool _cfAccountsOk(int status, String body) {
  if (!_cfApiOk(status, body)) return false;
  try {
    final parsed = jsonDecode(body);
    if (parsed is Map<String, dynamic>) {
      final result = parsed['result'];
      if (result is List) return result.isNotEmpty;
    }
  } catch (_) {}
  return false;
}

/// CONTROL validator: GET the stage's probe endpoint through
/// [http] and classify the outcome.
Future<ValidationResult> validateControl(
  CfStrategy strategy,
  CfStage stage,
  CloudflareHttp http,
  ValidatorInputs inputs,
) async {
  final started = DateTime.now();
  int elapsed() => DateTime.now().difference(started).inMilliseconds;
  try {
    switch (stage) {
      case CfStage.account:
        final account = inputs.account;
        if (account == null) {
          return ValidationResult.fail(FailureClass.prereqMissing, 0, 'no account added');
        }
        // Donor: unsaved credentials have no proven authScheme yet.
        // Mirror addAccount's fallback so an unusual-length Global
        // API Key is still offered for confirmation after its
        // global-header route works; saved accounts use only the
        // scheme already proven at add time.
        final firstBearer = useBearer(
          authScheme: account.authScheme,
          token: account.token,
          email: account.email,
        );
        final schemes = account.authScheme == null
            ? [firstBearer, !firstBearer]
            : [firstBearer];
        ValidationResult? last;
        for (final bearer in schemes.toSet()) {
          final headers = headersForAccount(
            authScheme: bearer ? 'bearer' : 'global',
            token: account.token,
            email: account.email,
          );
          final url = bearer
              ? Uri.parse('https://api.cloudflare.com/client/v4/user/tokens/verify')
              : Uri.parse('https://api.cloudflare.com/client/v4/user');
          final r = await http.request('GET', url, headers: headers, timeout: Duration(milliseconds: strategy.timeoutMs));
          // No answer is the route's failure: the other scheme would
          // travel the same way. (A transport failure throws and is
          // classified by the outer catch, below.)
          if (!_cfAccountOk(r.status, r.body, bearer)) {
            last = ValidationResult.fail(
              _classifyHttpStatus(r.status, r.body),
              elapsed(),
              'http=${r.status}',
              WirePhase.response,
            );
            continue;
          }
          // A token can be active while lacking account permission.
          // Prove the same account-list request that addAccount will
          // need before asking the user to save it.
          final accountsReply = await http.request(
            'GET',
            Uri.parse('https://api.cloudflare.com/client/v4/accounts'),
            headers: headers,
            timeout: Duration(milliseconds: strategy.timeoutMs),
          );
          if (_cfAccountsOk(accountsReply.status, accountsReply.body)) {
            return ValidationResult.pass(elapsed(), 'http=${accountsReply.status} accounts=true');
          }
          last = ValidationResult.fail(
            _classifyHttpStatus(accountsReply.status, accountsReply.body),
            elapsed(),
            'http=${accountsReply.status}',
            WirePhase.response,
          );
        }
        return last ?? ValidationResult.fail(FailureClass.authFailure, 0, 'credential_rejected');
      case CfStage.identity:
        // The carrier decides the probe: relay → the relay's health
        // endpoint; anything else → the WARP API probe (any HTTP
        // status counts as "answers").
        final carrier = strategy.route?.carrier ?? Carrier.direct;
        final base = carrier == Carrier.workerRelay ? inputs.relayBase : null;
        final url = base != null
            ? Uri.parse('$base/_health')
            : Uri.parse('https://api.cloudflareclient.com/v0a4471/reg/probe');
        final r = await http.request(
          'GET',
          url,
          headers: {'User-Agent': 'WARP for Android'},
          timeout: Duration(milliseconds: strategy.timeoutMs),
        );
        if (r.status > 0) {
          return ValidationResult.pass(elapsed(), 'http=${r.status}');
        }
        return ValidationResult.fail(FailureClass.apiFailure, elapsed(), 'no answer');
      case CfStage.deploy:
        final account = inputs.account;
        if (account == null) {
          return ValidationResult.fail(FailureClass.prereqMissing, 0, 'no account added');
        }
        final headers = headersForAccount(
          authScheme: account.authScheme,
          token: account.token,
          email: account.email,
        );
        final r = await http.request(
          'GET',
          Uri.parse('https://api.cloudflare.com/client/v4/accounts/${account.accountId}/workers/subdomain'),
          headers: headers,
          timeout: Duration(milliseconds: strategy.timeoutMs),
        );
        if (r.status >= 200 && r.status < 300) {
          final sub = _subdomainOf(r.body);
          if (sub.isNotEmpty) {
            return ValidationResult.pass(elapsed(), 'subdomain=$sub');
          }
          return ValidationResult.fail(FailureClass.accountSetup, elapsed(), 'no workers.dev subdomain');
        }
        return ValidationResult.fail(
          _classifyHttpStatus(r.status, r.body),
          elapsed(),
          'http=${r.status}',
          WirePhase.response,
        );
      case CfStage.config:
        final text = inputs.configJson;
        if (text == null || text.isEmpty) {
          return ValidationResult.fail(FailureClass.prereqMissing, 0, 'no config');
        }
        try {
          final parsed = jsonDecode(text);
          if (parsed is Map<String, dynamic>) {
            return ValidationResult.pass(elapsed(), 'config parses');
          }
          return ValidationResult.fail(FailureClass.configParseFailure, elapsed(), 'config is not an object');
        } catch (_) {
          return ValidationResult.fail(FailureClass.configParseFailure, elapsed(), 'config does not parse');
        }
      case CfStage.scan:
      case CfStage.connect:
        return ValidationResult.fail(
          FailureClass.prereqMissing,
          0,
          'DATA stages need a core measure, not a CONTROL validator',
        );
    }
  } on SocketException {
    return ValidationResult.fail(FailureClass.tcpTimeout, elapsed(), 'socket', WirePhase.connect);
  } on HttpException {
    return ValidationResult.fail(FailureClass.tlsFailure, elapsed(), 'http', WirePhase.secureConnect);
  } catch (_) {
    return ValidationResult.fail(FailureClass.timeout, elapsed(), 'error', WirePhase.start);
  }
}

String _subdomainOf(String body) {
  try {
    final parsed = jsonDecode(body);
    if (parsed is Map<String, dynamic>) {
      final result = parsed['result'];
      if (result is Map<String, dynamic>) {
        return (result['subdomain'] as String?) ?? '';
      }
    }
  } catch (_) {}
  return '';
}

/// Build the engine's validator: CONTROL stages run [validateControl]
/// (with [inputs] captured per call); DATA stages run the injected
/// [measure] (a throwaway-core run of the shaped config, returning
/// its validation) — or report PREREQ_MISSING when none is wired.
Future<ValidationResult> Function(CfStrategy, CfStage, EngineContext) cfValidatorFactory({
  required CloudflareHttp http,
  required ValidatorInputs Function() inputs,
  Future<ValidationResult> Function(CfStrategy strategy, CfStage stage)? measure,
}) =>
    (strategy, stage, ctx) async {
      if (stage.layer == CfLayer.control) {
        return validateControl(strategy, stage, http, inputs());
      }
      if (measure == null) {
        return ValidationResult.fail(
          FailureClass.prereqMissing,
          0,
          'no DATA measure wired',
        );
      }
      return measure(strategy, stage);
    };
