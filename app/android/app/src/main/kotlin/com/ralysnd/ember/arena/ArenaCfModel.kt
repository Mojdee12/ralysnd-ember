package com.ralysnd.ember.arena

/**
 * B2180 extraction from donor engines/cfnet/CfModel.kt: ONLY the four pure
 * model types CfShape needs (Family, AddressPolicy, TunnelShape, ShapeSpec),
 * verbatim. The cfnet engine (CfNetManager, strategies, CfStage, Layer,
 * WireShape, RouteSpec, Strategy, Carrier) is NOT copied (B-12).
 */
/** Which family the tunnel's address uses. */
enum class Family(val key: String) { V4("v4"), V6("v6"), DUAL("dual") }

/** Where the tunnel's dialled address comes from. */
enum class AddressPolicy(val key: String) {
    RESOLVED("resolved"),       // the config's own address / its SNI resolved
    CLEAN_IP("clean"),          // a scanner-validated clean IP, original name pinned as SNI/host
    CF_EDGE("cfedge"),          // a CfEdge proven edge, name pinned
    IPV6_TWIN("v6twin"),        // the Cloudflare IPv6 twin (CfEdgeHeal)
}

/** How the tunnel's TLS is shaped. The engine applies this instead of the old always-on CfUnfilter. */
enum class TunnelShape(val key: String) {
    AS_IS("asis"),              // the config's own handshake, untouched -- the baseline every other shape is measured against
    CHROME("chrome"),           // uTLS chrome, no fragment
    FRAG_FP("fragfp"),          // unsafe fp + semi-python ciphers + finalmask tlshello-0-len (PattNG's method)
    FRAG_CHROME("fragchrome"),  // uTLS chrome + the same tlshello finalmask (uTLS kept on)
    ECH("ech"),                 // fp chrome, echConfigList cloudflare-ech.com+udp://1.1.1.1, no finalmask (the screenshot)
    // Fingerprint-only: each a different uTLS ClientHello the core ships (checked in libgojni.so).
    FIREFOX("firefox"), SAFARI("safari"), RANDOMIZED("randomized"),
    IOS("ios"), EDGE("edge"), ANDROID("android"),
    // XHTTP transport tuning -- only for a config whose server already speaks XHTTP (the transport
    // itself is the server's choice, not ours). ALPN decides the HTTP version Xray dials:
    XHTTP_H2("xhttp_h2"),               // HTTP/2 (ALPN h2), packet-up: the CDN-safe XHTTP
    XHTTP_H2_STREAM("xhttp_h2_stream"), // HTTP/2, stream-up: one long upload -- only where the CDN streams request bodies
    XHTTP_H11("xhttp_h11"),             // HTTP/1.1 (ALPN http/1.1), packet-up: where HTTP/2 is throttled
    XHTTP_H2_FRAG("xhttp_h2_frag"),     // HTTP/2 packet-up with the tlshello fragmentation
    MASQUE_H2("masque_h2"),     // Aether MASQUE over HTTP/2 (not an Xray TLS shape)
    WARP("warp"),               // WARP WireGuard directly
    CHAIN_TOR("chain_tor"),     // WARP outer, Tor inner
    CHAIN_PSIPHON("chain_psiphon"), // WARP outer, Psiphon inner
}

/** The concrete inputs a DATA strategy applies. */
data class ShapeSpec(
    val shape: TunnelShape,
    val family: Family = Family.V4,
    val addressPolicy: AddressPolicy = AddressPolicy.RESOLVED,
    /** Alternate port to try instead of the config's own, or 0 to keep it. */
    val port: Int = 0,
) {
    /** Only meaningful for a config whose transport is XHTTP. */
    val needsXhttp: Boolean get() = shape in XHTTP_SHAPES

    companion object {
        val XHTTP_SHAPES = setOf(TunnelShape.XHTTP_H2, TunnelShape.XHTTP_H2_STREAM, TunnelShape.XHTTP_H11, TunnelShape.XHTTP_H2_FRAG)
        /** The transport names that are XHTTP ("splithttp" is its older name). */
        val XHTTP_NETWORKS = setOf("xhttp", "splithttp")
    }
}
