import { describe, expect, it } from 'vitest';
import {
  RANDOM_DONOR_NAME_VARIANT_COUNT,
  RANDOM_SUPPORT_MESSAGE_VARIANT_COUNT,
  randomTrakteerDonorName,
  randomTrakteerSupportMessage,
  resolveTrakteerSessionContent,
  type TrakteerApplicationSettings,
} from '../../src/worker/trakteer-content';

const enabledSettings: TrakteerApplicationSettings = {
  enabled: true,
  isAnonym: false,
  isPrivate: false,
  isShowingEmail: true,
  supportMessageEnabled: true,
  supportMessageTemplate: '',
  randomNameEnabled: false,
  randomMessageEnabled: false,
};

describe('per-application Trakteer content', () => {
  it('keeps hundreds of generated name and support-message variants available', () => {
    expect(RANDOM_DONOR_NAME_VARIANT_COUNT).toBeGreaterThanOrEqual(200);
    expect(RANDOM_SUPPORT_MESSAGE_VARIANT_COUNT).toBeGreaterThanOrEqual(200);
    expect(randomTrakteerDonorName()).toMatch(/^[A-Za-z]+ [A-Za-z]+$/);
    expect(randomTrakteerSupportMessage().length).toBeGreaterThan(20);
  });

  it('leaves all legacy fields untouched when app-specific settings are not opted in', () => {
    expect(resolveTrakteerSessionContent({
      settings: { ...enabledSettings, enabled: false },
      appName: 'QuranKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: null,
    })).toEqual({});
  });

  it('uses only the identity footer when no custom or random message is enabled', () => {
    expect(resolveTrakteerSessionContent({
      settings: enabledSettings,
      appName: 'QuranKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: null,
    })).toEqual({
      displayName: 'Zevo Pay',
      isAnonym: false,
      isPrivate: false,
      isShowingEmail: true,
      supportMessage: 'Support: QuranKu | QRN-A39C9B325E',
    });
  });

  it('appends the app identity and reference after the default text', () => {
    expect(resolveTrakteerSessionContent({
      settings: { ...enabledSettings, supportMessageTemplate: 'Terima kasih sudah mendukung.' },
      appName: 'QuranKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: null,
    }).supportMessage).toBe('Terima kasih sudah mendukung.\nSupport: QuranKu | QRN-A39C9B325E');
  });

  it('lets a per-payment API message replace the app default', () => {
    expect(resolveTrakteerSessionContent({
      settings: { ...enabledSettings, supportMessageTemplate: 'Default aplikasi.' },
      appName: 'QuranKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: 'Pesan untuk payment ini.',
    }).supportMessage).toBe('Pesan untuk payment ini.\nSupport: QuranKu | QRN-A39C9B325E');
  });

  it('uses random content only when its per-app switches are enabled', () => {
    const content = resolveTrakteerSessionContent({
      settings: { ...enabledSettings, randomNameEnabled: true, randomMessageEnabled: true },
      appName: 'QuranKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: null,
    });
    expect(content.displayName).toMatch(/^[A-Za-z]+ [A-Za-z]+$/);
    expect(content.supportMessage).toMatch(/^.+\. .+\nSupport: QuranKu \| QRN-A39C9B325E$/);
  });

  it('uses only the reference footer when an API explicitly supplies an empty message', () => {
    expect(resolveTrakteerSessionContent({
      settings: { ...enabledSettings, supportMessageTemplate: 'Default aplikasi.', randomMessageEnabled: true },
      appName: 'QuranKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: '',
    }).supportMessage).toBe('Support: QuranKu | QRN-A39C9B325E');
  });

  it('normalizes application control characters so the reference stays on the final line', () => {
    expect(resolveTrakteerSessionContent({
      settings: enabledSettings,
      appName: 'Quran\nKu',
      referenceCode: 'QRN-A39C9B325E',
      supportMessageOverride: null,
    }).supportMessage).toBe('Support: Quran Ku | QRN-A39C9B325E');
  });
});
