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
  info: vi.fn(),
  warning: vi.fn(),
  setFailed: vi.fn(),
}));

vi.mock('node:fs', () => ({
  chmodSync: vi.fn(),
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  unlinkSync: vi.fn(),
  writeFileSync: vi.fn(),
}));

describe('action/lib', () => {
  const ORIGINAL_WORKSPACE = process.env.GITHUB_WORKSPACE;

  beforeEach(() => {
    process.env.GITHUB_WORKSPACE = path.resolve('/mock/workspace');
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
    test('decodes valid Base64-encoded JSON objects (ignoring whitespace)', () => {
      const json = '{"tokens":{"default":{"client_id":"abc"}}}';
      const b64 = Buffer.from(json, 'utf8').toString('base64');
      const withWhitespace = `${b64.slice(0, 8)}\n  ${b64.slice(8)}`;
      expect(decodeBase64Json(withWhitespace, 'clasprc_json')).toBe(json);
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
    test('restores .clasprc.json and custom clasp_json_path', () => {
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
        'utf8',
      );
      expect(fs.chmodSync).toHaveBeenCalledWith(expectedClasprc, 0o600);
      expect(core.saveState).toHaveBeenCalledWith(
        'clasprc_path',
        expectedClasprc,
      );

      expect(fs.mkdirSync).toHaveBeenCalledWith(path.dirname(expectedClasp), {
        recursive: true,
      });
      expect(fs.writeFileSync).toHaveBeenCalledWith(
        expectedClasp,
        '{"scriptId":"prod-123"}',
        'utf8',
      );
      expect(fs.chmodSync).toHaveBeenCalledWith(expectedClasp, 0o600);
      expect(core.saveState).toHaveBeenCalledWith(
        'clasp_json_path',
        expectedClasp,
      );
      expect(core.setFailed).not.toHaveBeenCalled();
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
        'utf8',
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
