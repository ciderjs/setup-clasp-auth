import { describe, expect, test } from 'vitest';
import {
  validateClaspConfig,
  validateClaspProjectConfig,
} from '../src/validation';

describe('validateClaspConfig', () => {
  test('accepts legacy clasp v2 format', () => {
    const v2 = JSON.stringify({
      token: {
        access_token: 'ya29.access',
        refresh_token: '1//refresh',
        scope: 'https://www.googleapis.com/auth/script.projects',
        token_type: 'Bearer',
        expiry_date: 1700000000000,
      },
      oauth2ClientSettings: {
        clientId: 'client-id.apps.googleusercontent.com',
        clientSecret: 'client-secret',
        redirectUri: 'http://localhost',
      },
    });
    expect(validateClaspConfig(v2)).toBe(true);
  });

  test('accepts clasp v3 format with tokens.default', () => {
    const v3Default = JSON.stringify({
      tokens: {
        default: {
          client_id: '1072944905499-xxx.apps.googleusercontent.com',
          client_secret: 'GOCSPX-secret',
          type: 'authorized_user',
          refresh_token: '1//refresh-token',
        },
      },
    });
    expect(validateClaspConfig(v3Default)).toBe(true);
  });

  test('accepts clasp v3 format with named user profile', () => {
    const v3Named = JSON.stringify({
      tokens: {
        work: {
          client_id: '1072944905499-xxx.apps.googleusercontent.com',
          client_secret: 'GOCSPX-secret',
          type: 'authorized_user',
          refresh_token: '1//refresh-token',
          access_token: 'ya29.access-token',
        },
      },
    });
    expect(validateClaspConfig(v3Named)).toBe(true);
  });

  test('rejects invalid JSON or non-object values', () => {
    expect(validateClaspConfig('{ invalid')).toBe(false);
    expect(validateClaspConfig('null')).toBe(false);
    expect(validateClaspConfig('[]')).toBe(false);
    expect(validateClaspConfig('"string"')).toBe(false);
  });

  test('rejects incomplete v2 and v3 configs', () => {
    // v2 missing clientSecret
    expect(
      validateClaspConfig(
        JSON.stringify({
          token: { access_token: 'a', refresh_token: 'r' },
          oauth2ClientSettings: { clientId: 'id' },
        }),
      ),
    ).toBe(false);

    // v3 empty tokens map
    expect(validateClaspConfig(JSON.stringify({ tokens: {} }))).toBe(false);

    // v3 missing refresh_token and access_token
    expect(
      validateClaspConfig(
        JSON.stringify({
          tokens: {
            default: {
              client_id: 'id',
              type: 'authorized_user',
            },
          },
        }),
      ),
    ).toBe(false);

    // v3 missing client_id
    expect(
      validateClaspConfig(
        JSON.stringify({
          tokens: {
            default: {
              client_secret: 'GOCSPX-secret',
              refresh_token: '1//refresh',
              type: 'authorized_user',
            },
          },
        }),
      ),
    ).toBe(false);

    // v3 authorized_user missing client_secret
    expect(
      validateClaspConfig(
        JSON.stringify({
          tokens: {
            default: {
              client_id: 'id',
              refresh_token: '1//refresh',
              type: 'authorized_user',
            },
          },
        }),
      ),
    ).toBe(false);

    // v3 authorized_user with only access_token (missing refresh_token)
    expect(
      validateClaspConfig(
        JSON.stringify({
          tokens: {
            default: {
              client_id: 'id',
              client_secret: 'GOCSPX-secret',
              access_token: 'ya29.access',
              type: 'authorized_user',
            },
          },
        }),
      ),
    ).toBe(false);
  });
});

describe('validateClaspProjectConfig', () => {
  test('accepts valid .clasp.json with scriptId', () => {
    expect(
      validateClaspProjectConfig(
        JSON.stringify({ scriptId: 'abc123', rootDir: './dist' }),
      ),
    ).toBe(true);
  });

  test('rejects missing, empty, or malformed .clasp.json', () => {
    expect(validateClaspProjectConfig('{}')).toBe(false);
    expect(validateClaspProjectConfig(JSON.stringify({ scriptId: '' }))).toBe(
      false,
    );
    expect(
      validateClaspProjectConfig(JSON.stringify({ scriptId: '   ' })),
    ).toBe(false);
    expect(validateClaspProjectConfig('not json')).toBe(false);
    expect(validateClaspProjectConfig('[]')).toBe(false);
  });
});
