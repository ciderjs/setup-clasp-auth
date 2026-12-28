export interface ClaspV2Config {
  token: {
    access_token: string;
    refresh_token: string;
    scope: string;
    token_type: string;
    expiry_date: number;
  };
  oauth2ClientSettings: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  };
}

export interface ClaspV3TokenEntry {
  type?: string;
  client_id: string;
  client_secret?: string;
  refresh_token?: string;
  access_token?: string;
  scope?: string;
  token_type?: string;
  expiry_date?: number;
}

export interface ClaspV3Config {
  tokens: Record<string, ClaspV3TokenEntry>;
}

export type ClaspConfig = ClaspV2Config | ClaspV3Config;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidV2ClaspConfig(config: Record<string, unknown>): boolean {
  if (!isRecord(config.token) || !isRecord(config.oauth2ClientSettings)) {
    return false;
  }
  return (
    isNonEmptyString(config.token.access_token) &&
    isNonEmptyString(config.token.refresh_token) &&
    isNonEmptyString(config.oauth2ClientSettings.clientId) &&
    isNonEmptyString(config.oauth2ClientSettings.clientSecret)
  );
}

function isValidV3TokenEntry(entry: unknown): boolean {
  if (!isRecord(entry)) {
    return false;
  }
  if (entry.type === 'authorized_user') {
    return (
      isNonEmptyString(entry.client_id) &&
      isNonEmptyString(entry.client_secret) &&
      isNonEmptyString(entry.refresh_token)
    );
  }
  const hasClientId = isNonEmptyString(entry.client_id);
  const hasToken =
    isNonEmptyString(entry.refresh_token) ||
    isNonEmptyString(entry.access_token);
  const validType = entry.type === undefined || isNonEmptyString(entry.type);
  const validSecret =
    entry.client_secret === undefined ||
    typeof entry.client_secret === 'string';
  return hasClientId && hasToken && validType && validSecret;
}

function isValidV3ClaspConfig(config: Record<string, unknown>): boolean {
  if (!isRecord(config.tokens)) {
    return false;
  }
  const entries = Object.values(config.tokens);
  if (entries.length === 0) {
    return false;
  }
  return entries.some((entry) => isValidV3TokenEntry(entry));
}

export function validateClaspConfig(content: string): boolean {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!isRecord(parsed)) {
      return false;
    }
    return isValidV2ClaspConfig(parsed) || isValidV3ClaspConfig(parsed);
  } catch {
    return false;
  }
}

export interface ClaspProjectConfig {
  scriptId: string;
  rootDir?: string;
  projectId?: string;
  parentId?: string[];
}

export function validateClaspProjectConfig(content: string): boolean {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!isRecord(parsed)) {
      return false;
    }
    return isNonEmptyString(parsed.scriptId);
  } catch {
    return false;
  }
}
