const TOKEN_KEY = 'access_token'
const REFRESH_TOKEN_KEY = 'refresh_token'

const LEGACY_SESSION_KEYS = [
  'visitor_access_token',
  'visitor_email',
  'visitor_role',
  'admin_access_token',
  'admin_email',
]

export function clearLegacySessionData() {
  LEGACY_SESSION_KEYS.forEach((key) => localStorage.removeItem(key))
}

export function getStoredAccessToken() {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function getStoredRefreshToken() {
  return localStorage.getItem(REFRESH_TOKEN_KEY) || ''
}

export function setStoredSessionTokens(accessToken, refreshToken) {
  if (accessToken) {
    localStorage.setItem(TOKEN_KEY, accessToken)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }

  if (refreshToken !== undefined) {
    if (refreshToken) {
      localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken)
    } else {
      localStorage.removeItem(REFRESH_TOKEN_KEY)
    }
  }

  clearLegacySessionData()
}

export function clearStoredSessionTokens() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(REFRESH_TOKEN_KEY)
  clearLegacySessionData()
}
