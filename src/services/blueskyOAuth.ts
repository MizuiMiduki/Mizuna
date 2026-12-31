import { db, type AccountRecord } from '../db/database';
import { safeLocalStorage } from '../utils/storage';

export const BSKY_OAUTH_SCOPE = 'atproto transition:generic transition:chat.bsky';
const BSKY_OAUTH_PENDING_KEY = 'mizuna_bsky_oauth_pending';

export interface PendingBlueskyOAuthState {
  state: string;
  codeVerifier: string;
  issuer: string;
  tokenEndpoint: string;
  pdsUrl: string;
  pdsHost: string;
  clientId: string;
  redirectUri: string;
  dpopPublicJwk: JsonWebKey;
  dpopPrivateJwk: JsonWebKey;
  dpopNonce?: string;
}

export interface BlueskyOAuthAuthServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  pushed_authorization_request_endpoint?: string;
}

export interface BlueskyOAuthCompletionResult {
  accessToken: string;
  refreshToken?: string;
  did: string;
  handle: string;
  displayName: string;
  avatarUrl: string;
  pdsHost: string;
  dpopPublicJwk: JsonWebKey;
  dpopPrivateJwk: JsonWebKey;
  tokenEndpoint: string;
  issuer: string;
  clientId: string;
  dpopNonce?: string;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(hashBuffer));
}

export async function generateDpopKeyPair(): Promise<{
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
}> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'ECDSA',
      namedCurve: 'P-256',
    },
    true,
    ['sign', 'verify']
  );

  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  // Keep only standard public JWK fields in header
  const cleanPublicJwk: JsonWebKey = {
    kty: publicJwk.kty,
    crv: publicJwk.crv,
    x: publicJwk.x,
    y: publicJwk.y,
  };
  return { publicJwk: cleanPublicJwk, privateJwk };
}

export async function createDpopProof(params: {
  htm: string;
  htu: string;
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  nonce?: string;
  accessToken?: string;
}): Promise<string> {
  const cleanUrl = params.htu.split('?')[0].split('#')[0];
  const header = {
    typ: 'dpop+jwt',
    alg: 'ES256',
    jwk: {
      kty: params.publicJwk.kty,
      crv: params.publicJwk.crv,
      x: params.publicJwk.x,
      y: params.publicJwk.y,
    },
  };

  const payload: Record<string, unknown> = {
    jti: randomBase64Url(16),
    htm: params.htm.toUpperCase(),
    htu: cleanUrl,
    iat: Math.floor(Date.now() / 1000),
  };

  if (params.nonce) {
    payload.nonce = params.nonce;
  }
  if (params.accessToken) {
    payload.ath = await sha256Base64Url(params.accessToken);
  }

  const encoder = new TextEncoder();
  const encodedHeader = base64UrlEncode(encoder.encode(JSON.stringify(header)));
  const encodedPayload = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    params.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const signatureBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoder.encode(signingInput)
  );

  const encodedSignature = base64UrlEncode(new Uint8Array(signatureBuffer));
  return `${signingInput}.${encodedSignature}`;
}

export function getBlueskyOAuthClientConfig(): {
  clientId: string;
  redirectUri: string;
} {
  if (typeof window === 'undefined' || !window.location) {
    return {
      clientId: 'https://mizuna.blossomsarchive.com/oauth-client-metadata.json',
      redirectUri: 'https://mizuna.blossomsarchive.com/',
    };
  }

  const { protocol, hostname, port, origin } = window.location;
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1';
  if (isLoopback && protocol === 'http:') {
    const portSuffix = port ? `:${port}` : '';
    const redirectUri = `http://127.0.0.1${portSuffix}/`;
    const clientId = `http://localhost?redirect_uri=${encodeURIComponent(
      redirectUri
    )}&scope=${encodeURIComponent(BSKY_OAUTH_SCOPE)}`;
    return { clientId, redirectUri };
  }

  return {
    clientId: `${origin}/oauth-client-metadata.json`,
    redirectUri: `${origin}/`,
  };
}

/**
 * ハンドルまたはPDSホストから PDS URL と OAuth 認可サーバーメタデータを解決する
 */
export async function resolveBlueskyOAuthServer(
  identifierOrHost?: string
): Promise<{
  pdsUrl: string;
  pdsHost: string;
  authServer: BlueskyOAuthAuthServerMetadata;
  loginHint?: string;
}> {
  const raw = (identifierOrHost || '').trim().replace(/^@/, '');
  let pdsUrl = 'https://bsky.social';
  let loginHint: string | undefined;

  if (raw) {
    if (/^https?:\/\//i.test(raw)) {
      pdsUrl = raw.replace(/\/+$/, '');
    } else if (raw.includes('.')) {
      // Try resolving as handle first; if not a user handle, treat as PDS host
      try {
        const resolveRes = await fetch(
          `https://bsky.social/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(
            raw
          )}`
        );
        if (resolveRes.ok) {
          const resolveData = await resolveRes.json();
          const did = typeof resolveData?.did === 'string' ? resolveData.did : '';
          if (did.startsWith('did:plc:')) {
            loginHint = raw;
            const plcRes = await fetch(`https://plc.directory/${encodeURIComponent(did)}`);
            if (plcRes.ok) {
              const doc = await plcRes.json();
              const pdsService = Array.isArray(doc?.service)
                ? doc.service.find((s: any) => s?.id === '#atproto_pds' || s?.type === 'AtprotoPersonalDataServer')
                : null;
              if (typeof pdsService?.serviceEndpoint === 'string') {
                pdsUrl = pdsService.serviceEndpoint.replace(/\/+$/, '');
              }
            }
          } else if (did.startsWith('did:web:')) {
            loginHint = raw;
            const webHost = did.slice('did:web:'.length);
            const didRes = await fetch(`https://${webHost}/.well-known/did.json`);
            if (didRes.ok) {
              const doc = await didRes.json();
              const pdsService = Array.isArray(doc?.service)
                ? doc.service.find((s: any) => s?.id === '#atproto_pds' || s?.type === 'AtprotoPersonalDataServer')
                : null;
              if (typeof pdsService?.serviceEndpoint === 'string') {
                pdsUrl = pdsService.serviceEndpoint.replace(/\/+$/, '');
              }
            }
          }
        } else {
          // Treat as PDS host
          pdsUrl = `https://${raw.replace(/\/+$/, '')}`;
        }
      } catch {
        pdsUrl = `https://${raw.replace(/\/+$/, '')}`;
      }
    }
  }

  let authServerOrigin = pdsUrl;
  try {
    const prRes = await fetch(`${pdsUrl}/.well-known/oauth-protected-resource`);
    if (prRes.ok) {
      const prData = await prRes.json();
      if (Array.isArray(prData?.authorization_servers) && prData.authorization_servers[0]) {
        authServerOrigin = String(prData.authorization_servers[0]).replace(/\/+$/, '');
      }
    }
  } catch {
    // Fallback to pdsUrl
  }

  const asRes = await fetch(`${authServerOrigin}/.well-known/oauth-authorization-server`);
  if (!asRes.ok) {
    throw new Error(`OAuth metadata unavailable (HTTP ${asRes.status})`);
  }
  const authServer = (await asRes.json()) as BlueskyOAuthAuthServerMetadata;
  if (!authServer.authorization_endpoint || !authServer.token_endpoint) {
    throw new Error('Invalid OAuth authorization server metadata');
  }

  const pdsHost = pdsUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return { pdsUrl, pdsHost, authServer, loginHint };
}

async function postWithDpopNonceRetry(
  url: string,
  bodyParams: URLSearchParams,
  dpopPublicJwk: JsonWebKey,
  dpopPrivateJwk: JsonWebKey,
  initialNonce?: string
): Promise<{ res: Response; nonce?: string }> {
  let nonce = initialNonce;
  const doPost = async (n?: string) => {
    const dpop = await createDpopProof({
      htm: 'POST',
      htu: url,
      publicJwk: dpopPublicJwk,
      privateJwk: dpopPrivateJwk,
      nonce: n,
    });
    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        DPoP: dpop,
      },
      body: bodyParams.toString(),
    });
  };

  let res = await doPost(nonce);
  const nextNonce = res.headers?.get?.('DPoP-Nonce') || undefined;
  if (nextNonce) nonce = nextNonce;

  if ((res.status === 400 || res.status === 401) && nextNonce) {
    let shouldRetry = false;
    try {
      const cloned = res.clone();
      const errBody = await cloned.json();
      if (errBody?.error === 'use_dpop_nonce') {
        shouldRetry = true;
      }
    } catch {
      shouldRetry = true;
    }
    if (shouldRetry) {
      res = await doPost(nonce);
      const retryNonce = res.headers?.get?.('DPoP-Nonce') || undefined;
      if (retryNonce) nonce = retryNonce;
    }
  }

  return { res, nonce };
}

/**
 * Bluesky OAuth 認可フローを開始し、認可画面 URL を返す
 */
export async function startBlueskyOAuthLogin(identifierOrHost?: string): Promise<string> {
  const { pdsUrl, pdsHost, authServer, loginHint } =
    await resolveBlueskyOAuthServer(identifierOrHost);
  const { clientId, redirectUri } = getBlueskyOAuthClientConfig();
  const { publicJwk, privateJwk } = await generateDpopKeyPair();

  const state = randomBase64Url(16);
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);

  let dpopNonce: string | undefined;
  let authorizeUrl: string;

  if (authServer.pushed_authorization_request_endpoint) {
    const parParams = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: BSKY_OAUTH_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    if (loginHint) {
      parParams.set('login_hint', loginHint);
    }

    const parResult = await postWithDpopNonceRetry(
      authServer.pushed_authorization_request_endpoint,
      parParams,
      publicJwk,
      privateJwk
    );
    dpopNonce = parResult.nonce;

    if (!parResult.res.ok) {
      let detail = `HTTP ${parResult.res.status}`;
      try {
        const errData = await parResult.res.json();
        if (errData?.error_description || errData?.error) {
          detail = `${errData.error || 'error'}: ${errData.error_description || detail}`;
        }
      } catch {
        // Ignore parse error
      }
      throw new Error(`OAuth PAR failed (${detail})`);
    }
    const parData = await parResult.res.json();
    const requestUri = String(parData?.request_uri || '');
    if (!requestUri) {
      throw new Error('OAuth PAR response missing request_uri');
    }

    authorizeUrl = `${authServer.authorization_endpoint}?client_id=${encodeURIComponent(
      clientId
    )}&request_uri=${encodeURIComponent(requestUri)}`;
  } else {
    const authParams = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: BSKY_OAUTH_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    if (loginHint) {
      authParams.set('login_hint', loginHint);
    }
    authorizeUrl = `${authServer.authorization_endpoint}?${authParams.toString()}`;
  }

  const pending: PendingBlueskyOAuthState = {
    state,
    codeVerifier,
    issuer: authServer.issuer,
    tokenEndpoint: authServer.token_endpoint,
    pdsUrl,
    pdsHost,
    clientId,
    redirectUri,
    dpopPublicJwk: publicJwk,
    dpopPrivateJwk: privateJwk,
    dpopNonce,
  };
  safeLocalStorage.setItem(BSKY_OAUTH_PENDING_KEY, JSON.stringify(pending));
  return authorizeUrl;
}

/**
 * Bluesky OAuth コールバック (?code=...&state=...) を処理してトークンとプロフィールを取得する
 */
export async function completeBlueskyOAuthCallback(
  search: string
): Promise<BlueskyOAuthCompletionResult> {
  const params = new URLSearchParams(search);
  const error = params.get('error');
  if (error) {
    safeLocalStorage.removeItem(BSKY_OAUTH_PENDING_KEY);
    throw new Error(params.get('error_description') || error);
  }

  const code = params.get('code');
  const state = params.get('state');
  const iss = params.get('iss');

  const rawPending = safeLocalStorage.getItem(BSKY_OAUTH_PENDING_KEY);
  safeLocalStorage.removeItem(BSKY_OAUTH_PENDING_KEY);
  if (!rawPending) {
    throw new Error('OAuth session state not found');
  }

  const pending = JSON.parse(rawPending) as PendingBlueskyOAuthState;
  if (!code || !state || state !== pending.state) {
    throw new Error('OAuth state mismatch');
  }
  if (iss && pending.issuer && iss !== pending.issuer) {
    throw new Error('OAuth issuer mismatch');
  }

  const tokenParams = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    client_id: pending.clientId,
    code_verifier: pending.codeVerifier,
  });

  const tokenResult = await postWithDpopNonceRetry(
    pending.tokenEndpoint,
    tokenParams,
    pending.dpopPublicJwk,
    pending.dpopPrivateJwk,
    pending.dpopNonce
  );

  if (!tokenResult.res.ok) {
    let detail = `HTTP ${tokenResult.res.status}`;
    try {
      const errData = await tokenResult.res.json();
      if (errData?.error_description || errData?.error) {
        detail = `${errData.error || 'error'}: ${errData.error_description || detail}`;
      }
    } catch {
      // Ignore parse error
    }
    throw new Error(`OAuth token exchange failed (${detail})`);
  }

  const tokenData = await tokenResult.res.json();
  const accessToken = String(tokenData.access_token || '');
  const refreshToken =
    typeof tokenData.refresh_token === 'string' ? tokenData.refresh_token : undefined;
  const did = String(tokenData.sub || '');
  if (!accessToken || !did) {
    throw new Error('OAuth token response missing access_token or sub');
  }

  let handle = did;
  let displayName = '';
  let avatarUrl = '';
  let latestNonce = tokenResult.nonce;
  let resolvedPdsUrl = pending.pdsUrl;
  let resolvedPdsHost = pending.pdsHost;

  // 1. Resolve user's actual PDS & handle from DID document (important when logging in via bsky.social entryway)
  try {
    let doc: any = null;
    if (did.startsWith('did:plc:')) {
      const plcRes = await fetch(`https://plc.directory/${encodeURIComponent(did)}`);
      if (plcRes.ok) doc = await plcRes.json();
    } else if (did.startsWith('did:web:')) {
      const webHost = did.slice('did:web:'.length);
      const didRes = await fetch(`https://${webHost}/.well-known/did.json`);
      if (didRes.ok) doc = await didRes.json();
    }
    if (doc) {
      const pdsService = Array.isArray(doc?.service)
        ? doc.service.find(
            (s: any) => s?.id === '#atproto_pds' || s?.type === 'AtprotoPersonalDataServer'
          )
        : null;
      if (typeof pdsService?.serviceEndpoint === 'string' && pdsService.serviceEndpoint) {
        resolvedPdsUrl = pdsService.serviceEndpoint.replace(/\/+$/, '');
        resolvedPdsHost = resolvedPdsUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      }
      if (Array.isArray(doc?.alsoKnownAs)) {
        const atEntry = doc.alsoKnownAs.find(
          (v: unknown) => typeof v === 'string' && v.startsWith('at://')
        );
        if (atEntry) {
          handle = atEntry.slice(5);
        }
      }
    }
  } catch {
    // Keep pending PDS & DID fallback
  }

  // 2. Fetch profile from public Bluesky AppView first (works reliably without PDS proxy issues)
  let profileFetched = false;
  try {
    const publicProfileRes = await fetch(
      `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`
    );
    if (publicProfileRes.ok) {
      const profile = await publicProfileRes.json();
      if (profile?.handle) handle = String(profile.handle);
      if (profile?.displayName) displayName = String(profile.displayName);
      if (profile?.avatar) avatarUrl = String(profile.avatar);
      profileFetched = true;
    }
  } catch {
    // Fallback to PDS getProfile below
  }

  if (!profileFetched) {
    try {
      const profileUrl = `${resolvedPdsUrl}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(
        did
      )}`;
      const dpop = await createDpopProof({
        htm: 'GET',
        htu: profileUrl,
        publicJwk: pending.dpopPublicJwk,
        privateJwk: pending.dpopPrivateJwk,
        nonce: latestNonce,
        accessToken,
      });
      let profileRes = await fetch(profileUrl, {
        headers: {
          Authorization: `DPoP ${accessToken}`,
          DPoP: dpop,
        },
      });
      const pNonce = profileRes.headers?.get?.('DPoP-Nonce') || undefined;
      if (pNonce) latestNonce = pNonce;

      if ((profileRes.status === 400 || profileRes.status === 401) && pNonce) {
        const retryDpop = await createDpopProof({
          htm: 'GET',
          htu: profileUrl,
          publicJwk: pending.dpopPublicJwk,
          privateJwk: pending.dpopPrivateJwk,
          nonce: pNonce,
          accessToken,
        });
        profileRes = await fetch(profileUrl, {
          headers: {
            Authorization: `DPoP ${accessToken}`,
            DPoP: retryDpop,
          },
        });
      }

      if (profileRes.ok) {
        const profile = await profileRes.json();
        if (profile?.handle) handle = String(profile.handle);
        if (profile?.displayName) displayName = String(profile.displayName);
        if (profile?.avatar) avatarUrl = String(profile.avatar);
      }
    } catch {
      // Fallback to handle/DID only
    }
  }

  return {
    accessToken,
    refreshToken,
    did,
    handle,
    displayName: displayName || handle,
    avatarUrl,
    pdsHost: resolvedPdsHost,
    dpopPublicJwk: pending.dpopPublicJwk,
    dpopPrivateJwk: pending.dpopPrivateJwk,
    tokenEndpoint: pending.tokenEndpoint,
    issuer: pending.issuer,
    clientId: pending.clientId,
    dpopNonce: latestNonce,
  };
}

/**
 * OAuth リフレッシュトークンを使用してアクセストークンを更新する
 */
export async function refreshBlueskyOAuthToken(account: AccountRecord): Promise<{
  token: string;
  refreshToken?: string;
  dpopNonce?: string;
}> {
  if (
    !account.refreshToken ||
    !account.oauthTokenEndpoint ||
    !account.dpopPublicJwk ||
    !account.dpopPrivateJwk
  ) {
    throw new Error('Missing OAuth refresh credentials');
  }

  const clientId = account.oauthClientId || getBlueskyOAuthClientConfig().clientId;
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: account.refreshToken,
    client_id: clientId,
  });

  const result = await postWithDpopNonceRetry(
    account.oauthTokenEndpoint,
    body,
    account.dpopPublicJwk,
    account.dpopPrivateJwk,
    account.dpopNonce
  );

  if (!result.res.ok) {
    throw new Error(`Bluesky OAuth refresh failed (HTTP ${result.res.status})`);
  }

  const data = await result.res.json();
  const nextToken = String(data.access_token || account.token);
  const nextRefresh =
    typeof data.refresh_token === 'string' ? data.refresh_token : account.refreshToken;

  account.token = nextToken;
  account.refreshToken = nextRefresh;
  if (result.nonce) account.dpopNonce = result.nonce;

  if (typeof account.id === 'number') {
    await db.account.update(account.id, {
      token: nextToken,
      refreshToken: nextRefresh,
      dpopNonce: account.dpopNonce,
    });
  }

  return {
    token: nextToken,
    refreshToken: nextRefresh,
    dpopNonce: account.dpopNonce,
  };
}
