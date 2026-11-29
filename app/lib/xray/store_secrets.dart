/// Build 2159 (S-1): the store document's profile, warp and
/// subscription secrets — pure helpers over JSON maps.
///
/// Up to 2158 the Keystore vaulting of build 2149 (audit
/// A43-03) covered only the XraySettings secrets: every
/// profile credential (a VLESS uuid, a WireGuard private
/// key, an SSH private key…), every subscription URL (a
/// bearer token in path/query form) and its custom headers
/// still landed in state.json in plaintext, and rode every
/// backup export verbatim. This file is the profile /
/// subscription half of the 2149 pattern, kept pure (JSON
/// maps in, JSON maps out, no platform channel) so the
/// persisted and exported shapes are unit-testable exactly
/// like [scrubSettingsSecrets] is: the controller vaults
/// the extracted blobs through SecretStore FIRST, and the
/// document is scrubbed only when every vault write landed
/// — any vault failure keeps the plaintext document, so a
/// save can never lose a secret (see XrayController's
/// _vaultStoreSecrets / _overlayStoreSecrets).
///
/// The vault blob for one owner is a single JSON map of
/// field → value holding only the NON-EMPTY secret fields,
/// stored under [profileSecretsVaultKey] /
/// [warpProfileSecretsVaultKey] /
/// [subscriptionSecretsVaultKey]. The apply side fills
/// only fields the document carries empty — a non-empty
/// document value wins, exactly as in the settings flow:
/// it is a pre-2159 store not yet migrated, or a restored
/// pre-2159 backup, both complete snapshots newer than
/// whatever the vault holds.

/// The Profile JSON fields whose values are SECRETS
/// (build 2159, S-1): the protocol credential slot, the
/// SSH credential trio, the WireGuard private key and
/// pre-shared key, the Hysteria2 obfs password, the
/// Tailscale auth key, the VLESS-encryption user string,
/// and the two verbatim extra-parameter blobs (Sudoku and
/// NaiveProxy) that can carry credentials of their own.
/// The .conf's unmodelled keys ride along too: an
/// AmneziaWG device key in wgExtraKeys is key material,
/// not configuration trivia.
const profileSecretFields = <String>{
  'uuidOrPassword',
  'sshPassword',
  'sshPrivateKey',
  'sshPrivateKeyPassphrase',
  'secretKey',
  'preSharedKey',
  'obfsPassword',
  'tailscaleAuthKey',
  'vlessEncryption',
  'sudokuOptions',
  'naiveExtraParams',
  'wgExtraKeys',
};

/// The WarpProfile JSON fields whose values are SECRETS
/// (build 2159, S-1): NONE today. WarpProfile.toJson
/// (xray_models.dart) carries only shaping choices —
/// protocol, transport, scan, SNI, DNS, exit location, a
/// pinned gateway, obfuscation, ECH, finalmask, dial mode
/// — and no credential: the Warp device keys are created
/// and held natively by the Warp registration path, never
/// in this document. The set (and the extract/scrub/apply
/// machinery below) exists so the warp section runs
/// through the same vault flow as every other section and
/// a future secret field is covered by adding its name
/// here — and so the empty truth is pinned by a test
/// instead of assumed.
const warpProfileSecretFields = <String>{};

/// The Subscription JSON fields whose values are SECRETS
/// (build 2159, S-1): both fetch URLs (a subscription URL
/// is a bearer credential — its path/query is the access
/// token) and the custom header map (an Authorization
/// header is the common case). The subscription's
/// deletedProfileData is handled as part of the same blob
/// — see [extractSubscriptionSecrets].
const subscriptionSecretFields = <String>{
  'url',
  'fallbackUrl',
  'customHeaders',
};

/// The reserved key inside a subscription's vault blob
/// under which the deleted profiles' own secret fields
/// ride (build 2159, S-1): a map of tombstone key →
/// profile-secret map, mirroring the document's
/// deletedProfileData shape.
const deletedProfileDataBlobKey = 'deletedProfileData';

/// The vault key a profile's secrets ride under.
String profileSecretsVaultKey(String profileId) =>
    'profile_secrets_$profileId';

/// The vault key the warp profile's secrets ride under.
const warpProfileSecretsVaultKey = 'warp_profile_secrets';

/// The vault key a subscription's secrets ride under.
String subscriptionSecretsVaultKey(String subscriptionId) =>
    'subscription_secrets_$subscriptionId';

bool _nonEmptyString(Object? v) => v is String && v.isNotEmpty;

/// The secret fields of a profile JSON map, as a vault
/// blob: field → value for every secret field the map
/// carries non-empty. An empty result means the profile
/// has no secrets to vault (its vault key is deleted
/// instead, so a cleared credential can never resurrect).
Map<String, Object?> extractProfileSecrets(Map<String, dynamic> profileJson) {
  final out = <String, Object?>{};
  for (final field in profileSecretFields) {
    final v = profileJson[field];
    if (_nonEmptyString(v)) out[field] = v;
  }
  return out;
}

/// A copy of a profile JSON map with every secret field
/// blanked (build 2159, S-1). Pure, like
/// [scrubSettingsSecrets]: the persisted and exported
/// shapes are unit-testable without a platform channel.
Map<String, dynamic> scrubProfileJson(Map<String, dynamic> profileJson) {
  final out = Map<String, dynamic>.of(profileJson);
  for (final field in profileSecretFields) {
    if (out.containsKey(field)) out[field] = '';
  }
  return out;
}

/// A copy of a profile JSON map with the vault blob's
/// values filled in — only into fields the map carries
/// empty (a non-empty document value wins; see the file
/// header). The exact inverse of [scrubProfileJson] for a
/// scrubbed map.
Map<String, dynamic> applyProfileSecrets(
  Map<String, dynamic> profileJson,
  Map<String, Object?> secrets,
) {
  final out = Map<String, dynamic>.of(profileJson);
  for (final field in profileSecretFields) {
    final v = secrets[field];
    if (_nonEmptyString(v) && !_nonEmptyString(out[field])) {
      out[field] = v;
    }
  }
  return out;
}

/// The secret fields of a warp profile JSON map, as a
/// vault blob. Empty by construction today — see
/// [warpProfileSecretFields].
Map<String, Object?> extractWarpProfileSecrets(
  Map<String, dynamic> warpJson,
) {
  final out = <String, Object?>{};
  for (final field in warpProfileSecretFields) {
    final v = warpJson[field];
    if (_nonEmptyString(v)) out[field] = v;
  }
  return out;
}

/// A copy of a warp profile JSON map with every secret
/// field blanked (build 2159, S-1) — an identity copy
/// while [warpProfileSecretFields] is empty.
Map<String, dynamic> scrubWarpProfileJson(Map<String, dynamic> warpJson) {
  final out = Map<String, dynamic>.of(warpJson);
  for (final field in warpProfileSecretFields) {
    if (out.containsKey(field)) out[field] = '';
  }
  return out;
}

/// A copy of a warp profile JSON map with the vault
/// blob's values filled into empty fields — the inverse
/// of [scrubWarpProfileJson].
Map<String, dynamic> applyWarpProfileSecrets(
  Map<String, dynamic> warpJson,
  Map<String, Object?> secrets,
) {
  final out = Map<String, dynamic>.of(warpJson);
  for (final field in warpProfileSecretFields) {
    final v = secrets[field];
    if (_nonEmptyString(v) && !_nonEmptyString(out[field])) {
      out[field] = v;
    }
  }
  return out;
}

Map<String, String> _stringEntries(Object? v) {
  if (v is! Map) return const {};
  final out = <String, String>{};
  v.forEach((k, value) {
    if (k is String && value is String) out[k] = value;
  });
  return out;
}

/// The secret fields of a subscription JSON map, as a
/// vault blob (build 2159, S-1): the two URLs and the
/// custom header map when non-empty, PLUS the secret
/// fields of every profile retained in the subscription's
/// deletedProfileData, folded in under
/// [deletedProfileDataBlobKey].
///
/// deletedProfileData decision (S-1): the tombstones keep
/// a deleted profile's FULL JSON (build 2149, A43-11) so
/// the recycle bin's Restore can re-add the config itself.
/// Scrubbing those secrets without vaulting them would
/// resurrect credential-less profiles on Restore — the
/// exact loss A43-11 fixed — so they are vaulted as part
/// of the subscription's own blob and scrubbed in the
/// document like every other secret here. Same-device
/// Restore keeps working whole; a cross-device restore
/// gets the tombstone keys (refresh stays blocked) with
/// scrubbed retained data — the established A43-10 trade.
Map<String, Object?> extractSubscriptionSecrets(
  Map<String, dynamic> subscriptionJson,
) {
  final out = <String, Object?>{};
  for (final field in const {'url', 'fallbackUrl'}) {
    final v = subscriptionJson[field];
    if (_nonEmptyString(v)) out[field] = v;
  }
  final headers = _stringEntries(subscriptionJson['customHeaders']);
  if (headers.isNotEmpty) out['customHeaders'] = headers;
  final deleted = subscriptionJson['deletedProfileData'];
  if (deleted is Map) {
    final folded = <String, Object?>{};
    deleted.forEach((key, entry) {
      if (key is String && entry is Map) {
        final secrets = extractProfileSecrets(
          entry.cast<String, dynamic>(),
        );
        if (secrets.isNotEmpty) folded[key] = secrets;
      }
    });
    if (folded.isNotEmpty) out[deletedProfileDataBlobKey] = folded;
  }
  return out;
}

/// A copy of a subscription JSON map with every secret
/// field blanked (build 2159, S-1): the URLs ride as '',
/// the custom headers as an empty map, and every retained
/// deleted profile is scrubbed by [scrubProfileJson].
Map<String, dynamic> scrubSubscriptionJson(
  Map<String, dynamic> subscriptionJson,
) {
  final out = Map<String, dynamic>.of(subscriptionJson);
  for (final field in const {'url', 'fallbackUrl'}) {
    if (out.containsKey(field)) out[field] = '';
  }
  if (out.containsKey('customHeaders')) {
    out['customHeaders'] = <String, String>{};
  }
  final deleted = out['deletedProfileData'];
  if (deleted is Map) {
    final scrubbed = <String, dynamic>{};
    deleted.forEach((key, entry) {
      scrubbed['$key'] = entry is Map
          ? scrubProfileJson(entry.cast<String, dynamic>())
          : entry;
    });
    out['deletedProfileData'] = scrubbed;
  }
  return out;
}

/// A copy of a subscription JSON map with the vault blob's
/// values filled in — only into fields the map carries
/// empty (a non-empty document value wins; see the file
/// header). The exact inverse of [scrubSubscriptionJson]
/// for a scrubbed map, the retained deleted profiles
/// included.
Map<String, dynamic> applySubscriptionSecrets(
  Map<String, dynamic> subscriptionJson,
  Map<String, Object?> secrets,
) {
  final out = Map<String, dynamic>.of(subscriptionJson);
  for (final field in const {'url', 'fallbackUrl'}) {
    final v = secrets[field];
    if (_nonEmptyString(v) && !_nonEmptyString(out[field])) {
      out[field] = v;
    }
  }
  final storedHeaders = _stringEntries(secrets['customHeaders']);
  if (storedHeaders.isNotEmpty &&
      _stringEntries(out['customHeaders']).isEmpty) {
    out['customHeaders'] = storedHeaders;
  }
  final folded = secrets[deletedProfileDataBlobKey];
  final deleted = out['deletedProfileData'];
  if (folded is Map && deleted is Map) {
    final restored = <String, dynamic>{};
    deleted.forEach((key, entry) {
      final entrySecrets = folded[key];
      restored['$key'] = entry is Map && entrySecrets is Map
          ? applyProfileSecrets(
              entry.cast<String, dynamic>(),
              entrySecrets.cast<String, Object?>(),
            )
          : entry;
    });
    out['deletedProfileData'] = restored;
  }
  return out;
}
