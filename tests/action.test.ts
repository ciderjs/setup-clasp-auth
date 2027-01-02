import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as core from '@actions/core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  cleanupClaspAuth,
  decodeBase64Json,
  resolveSafeClaspJsonPath,
  restoreClaspAuth,
} from '../src/action/lib';

vi.mock('@actions/core', () => ({
  getInput: vi.fn(),
  getState: vi.fn(),
  saveState: vi.fn(),
  setSecret: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  setFailed: vi.fn(),
}));

vi.mock('node:fs', () => ({
  chmodSync: vi.fn(),
  closeSync: vi.fn(),
  constants: { O_WRONLY: 1 },
  existsSync: vi.fn(),
  ftruncateSync: vi.fn(),
  lstatSync: vi.fn(),
  mkdirSync: vi.fn(),
  openSync: vi.fn(),
  realpathSync: vi.fn(),
  unlinkSync: vi.fn(),
  writeFileSync: vi.fn(),
}));

function makeEnoentError(): NodeJS.ErrnoException {
  const err = new Error('ENOENT') as NodeJS.ErrnoException;
  err.code = 'ENOENT';
  return err;
}

describe('action/lib', () => {
  const ORIGINAL_WORKSPACE = process.env.GITHUB_WORKSPACE;

  beforeEach(() => {
    process.env.GITHUB_WORKSPACE = path.resolve('/mock/workspace');
    vi.mocked(fs.lstatSync).mockImplementation(() => {
      throw makeEnoentError();
    });
    vi.mocked(fs.realpathSync).mockImplementation((p) => String(p));
    vi.mocked(fs.existsSync).mockReturnValue(true);
  });

  afterEach(() => {
    vi.resetAllMocks();
    if (ORIGINAL_WORKSPACE === undefined) {
      delete process.env.GITHUB_WORKSPACE;
    } else {
      process.env.GITHUB_WORKSPACE = ORIGINAL_WORKSPACE;
    }
  });

  describe('decodeBase64Json', () => {
    test('decodes valid Base64-encoded JSON objects and registers secrets', () => {
      const json = JSON.stringify({
        tokens: {
          default: {
            client_id: 'abc',
            client_secret: 'sec-v3',
            refresh_token: 'ref-v3',
            access_token: 'acc-v3',
            id_token: 'id-v3',
          },
        },
        oauth2ClientSettings: {
          clientSecret: 'sec-v2',
        },
      });
      const b64 = Buffer.from(json, 'utf8').toString('base64');
      const withWhitespace = `${b64.slice(0, 8)}\n  ${b64.slice(8)}`;

      expect(decodeBase64Json(withWhitespace, 'clasprc_json')).toBe(json);
      expect(core.setSecret).toHaveBeenCalledWith(json);
      expect(core.setSecret).toHaveBeenCalledWith('sec-v3');
      expect(core.setSecret).toHaveBeenCalledWith('ref-v3');
      expect(core.setSecret).toHaveBeenCalledWith('acc-v3');
      expect(core.setSecret).toHaveBeenCalledWith('id-v3');
      expect(core.setSecret).toHaveBeenCalledWith('sec-v2');
    });

    test('registers single-line normalized JSON for multi-line pretty-printed input', () => {
      const prettyObj = {
        tokens: {
          default: {
            client_id: 'abc',
            refresh_token: 'ref-pretty',
          },
        },
      };
      const prettyJson = JSON.stringify(prettyObj, null, 2);
      const compactJson = JSON.stringify(prettyObj);
      const b64 = Buffer.from(prettyJson, 'utf8').toString('base64');

      expect(decodeBase64Json(b64, 'clasprc_json')).toBe(prettyJson);
      expect(core.setSecret).toHaveBeenCalledWith(compactJson);
      expect(core.setSecret).toHaveBeenCalledWith('ref-pretty');
      expect(core.setSecret).not.toHaveBeenCalledWith(prettyJson);
    });

    test('rejects empty or invalid Base64 without leaking input value', () => {
      expect(() => decodeBase64Json('', 'clasprc_json')).toThrow(
        'Invalid Base64 format in "clasprc_json"',
      );
      expect(() =>
        decodeBase64Json('not-valid-base64!!!secret_value', 'clasprc_json'),
      ).toThrow(/^Invalid Base64 format in "clasprc_json"$/);
    });

    test('rejects Base64 decoding to invalid JSON or non-object JSON without leaking content', () => {
      const invalidJsonB64 = Buffer.from(
        'super-secret-plaintext',
        'utf8',
      ).toString('base64');
      expect(() => decodeBase64Json(invalidJsonB64, 'clasprc_json')).toThrow(
        /^Decoded "clasprc_json" is not valid JSON$/,
      );

      const arrayJsonB64 = Buffer.from('["secret"]', 'utf8').toString('base64');
      expect(() => decodeBase64Json(arrayJsonB64, 'clasp_json')).toThrow(
        /^Decoded "clasp_json" must be a JSON object$/,
      );

      const nullJsonB64 = Buffer.from('null', 'utf8').toString('base64');
      expect(() => decodeBase64Json(nullJsonB64, 'clasp_json')).toThrow(
        /^Decoded "clasp_json" must be a JSON object$/,
      );
    });
  });

  describe('resolveSafeClaspJsonPath', () => {
    test('resolves relative paths inside workspace', () => {
      const workspace = path.resolve('/mock/workspace');
      expect(resolveSafeClaspJsonPath(workspace, '.clasp-prod.json')).toBe(
        path.join(workspace, '.clasp-prod.json'),
      );
      expect(
        resolveSafeClaspJsonPath(workspace, 'apps/gas/.clasp-dev.json'),
      ).toBe(path.join(workspace, 'apps', 'gas', '.clasp-dev.json'));
      expect(resolveSafeClaspJsonPath(workspace, '..config.json')).toBe(
        path.join(workspace, '..config.json'),
      );
      expect(
        resolveSafeClaspJsonPath(workspace, '..configs/.clasp-prod.json'),
      ).toBe(path.join(workspace, '..configs', '.clasp-prod.json'));
    });

    test('rejects path traversal and absolute paths', () => {
      const workspace = path.resolve('/mock/workspace');
      expect(() => resolveSafeClaspJsonPath(workspace, '..')).toThrow(
        /inside the workspace/,
      );
      expect(() =>
        resolveSafeClaspJsonPath(workspace, '../outside.json'),
      ).toThrow(/inside the workspace/);
      expect(() =>
        resolveSafeClaspJsonPath(workspace, path.resolve('/etc/passwd')),
      ).toThrow(/relative path/);
      expect(() => resolveSafeClaspJsonPath(workspace, '   ')).toThrow(
        /must not be empty/,
      );
    });
  });

  describe('restoreClaspAuth', () => {
    test('restores .clasprc.json and custom clasp_json_path with mode 0o600 and pre-write saveState', () => {
      const clasprcB64 = Buffer.from('{"token":"abc"}', 'utf8').toString(
        'base64',
      );
      const claspB64 = Buffer.from('{"scriptId":"prod-123"}', 'utf8').toString(
        'base64',
      );

      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        if (name === 'clasp_json') return claspB64;
        if (name === 'clasp_json_path') return '.clasp-prod.json';
        return '';
      });

      restoreClaspAuth();

      const expectedClasprc = path.join(os.homedir(), '.clasprc.json');
      const expectedClasp = path.join(
        path.resolve('/mock/workspace'),
        '.clasp-prod.json',
      );

      expect(fs.writeFileSync).toHaveBeenCalledWith(
        expectedClasprc,
        '{"token":"abc"}',
        { encoding: 'utf8', mode: 0o600 },
      );
      expect(fs.chmodSync).toHaveBeenCalledWith(expectedClasprc, 0o600);
      expect(core.saveState).toHaveBeenCalledWith(
        'clasprc_path',
        expectedClasprc,
      );

      // saveState が writeFileSync より先に呼ばれていることを確認
      const saveStateOrders = vi.mocked(core.saveState).mock
        .invocationCallOrder;
      const writeOrders = vi.mocked(fs.writeFileSync).mock.invocationCallOrder;
      expect(saveStateOrders[0]).toBeLessThan(writeOrders[0] ?? Infinity);
      expect(saveStateOrders[1]).toBeLessThan(writeOrders[1] ?? Infinity);

      expect(fs.mkdirSync).toHaveBeenCalledWith(path.dirname(expectedClasp), {
        recursive: true,
      });
      expect(fs.writeFileSync).toHaveBeenCalledWith(
        expectedClasp,
        '{"scriptId":"prod-123"}',
        { encoding: 'utf8', mode: 0o600 },
      );
      expect(fs.chmodSync).toHaveBeenCalledWith(expectedClasp, 0o600);
      expect(core.saveState).toHaveBeenCalledWith(
        'clasp_json_path',
        expectedClasp,
      );
      expect(core.setFailed).not.toHaveBeenCalled();
    });

    test('warns when overwriting an existing writable regular file', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        return '';
      });
      vi.mocked(fs.lstatSync).mockReturnValue({
        isSymbolicLink: () => false,
        isDirectory: () => false,
      } as fs.Stats);
      vi.mocked(fs.openSync).mockReturnValue(42);

      restoreClaspAuth();

      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('Existing file found at'),
      );
      expect(fs.openSync).toHaveBeenCalledWith(
        path.join(os.homedir(), '.clasprc.json'),
        fs.constants.O_WRONLY,
      );
      expect(fs.ftruncateSync).toHaveBeenCalledWith(42, 0);
      expect(fs.writeFileSync).toHaveBeenCalledWith(42, '{}', 'utf8');
      expect(fs.closeSync).toHaveBeenCalledWith(42);
      expect(core.saveState).toHaveBeenCalledWith(
        'clasprc_path',
        path.join(os.homedir(), '.clasprc.json'),
      );
      expect(core.setFailed).not.toHaveBeenCalled();
    });

    test('does not register saveState when existing read-only file cannot be opened for writing', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        return '';
      });
      vi.mocked(fs.lstatSync).mockReturnValue({
        isSymbolicLink: () => false,
        isDirectory: () => false,
      } as fs.Stats);
      vi.mocked(fs.openSync).mockImplementation(() => {
        const err = new Error(
          'EACCES: permission denied',
        ) as NodeJS.ErrnoException;
        err.code = 'EACCES';
        throw err;
      });

      restoreClaspAuth();

      expect(core.saveState).not.toHaveBeenCalled();
      expect(fs.ftruncateSync).not.toHaveBeenCalled();
      expect(fs.writeFileSync).not.toHaveBeenCalled();
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('EACCES'),
      );
    });

    test('refuses to overwrite a symbolic link target', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        return '';
      });
      vi.mocked(fs.lstatSync).mockReturnValue({
        isSymbolicLink: () => true,
        isDirectory: () => false,
      } as fs.Stats);

      restoreClaspAuth();

      expect(fs.writeFileSync).not.toHaveBeenCalled();
      expect(core.saveState).not.toHaveBeenCalled();
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('Refusing to write to symbolic link'),
      );
    });

    test('rejects clasp_json_path whose real parent directory escapes workspace via symlink', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      const claspB64 = Buffer.from('{"scriptId":"id"}', 'utf8').toString(
        'base64',
      );
      const workspace = path.resolve('/mock/workspace');
      const symlinkDir = path.join(workspace, 'linked');

      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        if (name === 'clasp_json') return claspB64;
        if (name === 'clasp_json_path') return 'linked/.clasp.json';
        return '';
      });

      vi.mocked(fs.realpathSync).mockImplementation((p) => {
        if (String(p) === symlinkDir) {
          return path.resolve('/outside/secret');
        }
        return String(p);
      });

      restoreClaspAuth();

      expect(fs.mkdirSync).not.toHaveBeenCalled();
      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('inside the workspace'),
      );
    });

    test('defaults clasp_json_path to .clasp.json when omitted', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      const claspB64 = Buffer.from('{"scriptId":"id"}', 'utf8').toString(
        'base64',
      );

      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        if (name === 'clasp_json') return claspB64;
        return '';
      });

      restoreClaspAuth();

      const expectedClasp = path.join(
        path.resolve('/mock/workspace'),
        '.clasp.json',
      );
      expect(fs.writeFileSync).toHaveBeenCalledWith(
        expectedClasp,
        '{"scriptId":"id"}',
        { encoding: 'utf8', mode: 0o600 },
      );
    });

    test('calls setFailed on path traversal attempt', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      const claspB64 = Buffer.from('{}', 'utf8').toString('base64');

      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        if (name === 'clasp_json') return claspB64;
        if (name === 'clasp_json_path') return '../escape.json';
        return '';
      });

      restoreClaspAuth();

      expect(core.setFailed).toHaveBeenCalledWith(
        expect.stringContaining('inside the workspace'),
      );
    });

    test('calls setFailed without writing files when clasprc_json is invalid Base64 or non-JSON', () => {
      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return '!!!not-base64-secret!!!';
        return '';
      });

      restoreClaspAuth();

      expect(fs.writeFileSync).not.toHaveBeenCalled();
      expect(core.setFailed).toHaveBeenCalledWith(
        'Invalid Base64 format in "clasprc_json"',
      );
    });

    test('calls setFailed when clasp_json decodes to invalid JSON', () => {
      const clasprcB64 = Buffer.from('{}', 'utf8').toString('base64');
      const brokenClaspB64 = Buffer.from('{broken', 'utf8').toString('base64');

      vi.mocked(core.getInput).mockImplementation((name: string) => {
        if (name === 'clasprc_json') return clasprcB64;
        if (name === 'clasp_json') return brokenClaspB64;
        return '';
      });

      restoreClaspAuth();

      expect(core.setFailed).toHaveBeenCalledWith(
        'Decoded "clasp_json" is not valid JSON',
      );
    });
  });

  describe('cleanupClaspAuth', () => {
    test('deletes saved clasprc_path and clasp_json_path when they exist', () => {
      vi.mocked(core.getState).mockImplementation((name: string) => {
        if (name === 'clasprc_path') return '/home/user/.clasprc.json';
        if (name === 'clasp_json_path') return '/workspace/.clasp-prod.json';
        return '';
      });
      vi.mocked(fs.existsSync).mockReturnValue(true);

      cleanupClaspAuth();

      expect(fs.unlinkSync).toHaveBeenCalledWith('/home/user/.clasprc.json');
      expect(fs.unlinkSync).toHaveBeenCalledWith('/workspace/.clasp-prod.json');
    });

    test('continues cleaning up clasp_json_path even if clasprc_path removal fails', () => {
      vi.mocked(core.getState).mockImplementation((name: string) => {
        if (name === 'clasprc_path') return '/home/user/.clasprc.json';
        if (name === 'clasp_json_path') return '/workspace/.clasp-prod.json';
        return '';
      });
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.unlinkSync).mockImplementationOnce(() => {
        throw new Error('EACCES');
      });

      cleanupClaspAuth();

      expect(core.warning).toHaveBeenCalledWith(
        expect.stringContaining('EACCES'),
      );
      expect(fs.unlinkSync).toHaveBeenCalledWith('/workspace/.clasp-prod.json');
    });
  });
});
