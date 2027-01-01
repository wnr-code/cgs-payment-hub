export const MAX_CUSTOM_TRAKTEER_MESSAGE_LENGTH = 500;

const GIVEN_NAMES = [
  'Aisyah', 'Alya', 'Ahmad', 'Arif', 'Bagas', 'Bima', 'Citra', 'Dinda', 'Fajar', 'Farhan',
  'Hana', 'Ilham', 'Intan', 'Laila', 'Maya', 'Nabila', 'Rizki', 'Salma', 'Siti', 'Yusuf',
] as const;

const FAMILY_NAMES = [
  'Akbar', 'Ananda', 'Azhar', 'Fadhilah', 'Firmansyah', 'Hidayat', 'Kusuma', 'Lestari', 'Maulana', 'Nugraha',
  'Permata', 'Pratama', 'Purnama', 'Putri', 'Rahman', 'Ramadhan', 'Santoso', 'Saputra', 'Utami', 'Wibowo',
] as const;

const MESSAGE_OPENERS = [
  'Terima kasih sudah berbagi manfaat.',
  'Terus semangat berkarya.',
  'Turut mendukung langkah baik ini.',
  'Karya yang bermanfaat layak didukung.',
  'Semoga ikhtiar baik ini terus berjalan.',
  'Terima kasih atas karya yang menginspirasi.',
  'Semoga program ini makin berkembang.',
  'Senang bisa ikut mendukung.',
  'Semoga semakin banyak yang terbantu.',
  'Terus tebarkan hal-hal baik.',
  'Dukungan kecil untuk langkah yang berarti.',
  'Semoga perjalanan baik ini dimudahkan.',
  'Terima kasih telah menghadirkan manfaat.',
  'Semoga karya ini terus memberi kebaikan.',
  'Tetap semangat melanjutkan ikhtiar.',
  'Ikut mendukung niat baik ini.',
  'Semoga semakin banyak manfaat yang dibagikan.',
  'Terima kasih sudah terus berusaha.',
  'Semoga kegiatan ini berjalan lancar.',
  'Senang melihat usaha baik ini bertumbuh.',
] as const;

const MESSAGE_WISHES = [
  'Semoga setiap langkah diberi kelancaran.',
  'Semoga selalu dikelilingi kebaikan.',
  'Semoga manfaatnya menjangkau lebih banyak orang.',
  'Semoga usaha ini membawa berkah.',
  'Semoga dimudahkan dalam setiap prosesnya.',
  'Semoga terus tumbuh dan memberi manfaat.',
  'Semoga semua yang terlibat diberi kesehatan.',
  'Semoga niat baik ini mendapat jalan terbaik.',
  'Semoga karya ini menjadi kebaikan bersama.',
  'Semoga dukungan ini ikut menguatkan.',
  'Semoga makin banyak orang merasakan manfaatnya.',
  'Semoga segala urusannya dilancarkan.',
  'Semoga langkah berikutnya juga dimudahkan.',
  'Semoga terus istiqamah dalam kebaikan.',
  'Semoga selalu ada semangat untuk melanjutkan.',
  'Semoga hasilnya membawa kebaikan bagi banyak orang.',
  'Semoga setiap usaha bernilai baik.',
  'Semoga semakin kuat dan terus berkembang.',
  'Semoga kebaikan ini kembali kepada semua yang mendukung.',
  'Semoga selalu diberi kemudahan dan keberkahan.',
] as const;

/** The crossed combinations provide hundreds of distinct, short donor-name variants. */
export const RANDOM_DONOR_NAME_VARIANT_COUNT = GIVEN_NAMES.length * FAMILY_NAMES.length;
/** The crossed combinations provide hundreds of distinct, short message variants. */
export const RANDOM_SUPPORT_MESSAGE_VARIANT_COUNT = MESSAGE_OPENERS.length * MESSAGE_WISHES.length;

function randomIndex(length: number): number {
  const range = 0x1_0000_0000;
  const limit = Math.floor(range / length) * length;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0]! >= limit);
  return value[0]! % length;
}

export function randomTrakteerDonorName(): string {
  return `${GIVEN_NAMES[randomIndex(GIVEN_NAMES.length)]} ${FAMILY_NAMES[randomIndex(FAMILY_NAMES.length)]}`;
}

export function randomTrakteerSupportMessage(): string {
  return `${MESSAGE_OPENERS[randomIndex(MESSAGE_OPENERS.length)]} ${MESSAGE_WISHES[randomIndex(MESSAGE_WISHES.length)]}`;
}

export interface TrakteerApplicationSettings {
  enabled: boolean;
  isAnonym: boolean;
  isPrivate: boolean;
  isShowingEmail: boolean;
  supportMessageEnabled: boolean;
  supportMessageTemplate: string;
  randomNameEnabled: boolean;
  randomMessageEnabled: boolean;
}

export interface TrakteerSessionContent {
  displayName?: string;
  isAnonym?: boolean;
  isPrivate?: boolean;
  isShowingEmail?: boolean;
  supportMessage?: string;
}

function safeApplicationName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() || 'Zevo Pay';
}

/**
 * Resolve only the optional, per-app donor-facing settings. Returning an empty
 * object leaves the legacy Trakteer payload exactly as it was before opt-in.
 */
export function resolveTrakteerSessionContent(input: {
  settings: TrakteerApplicationSettings;
  appName: string;
  referenceCode: string;
  supportMessageOverride: string | null;
}): TrakteerSessionContent {
  const { settings } = input;
  if (!settings.enabled) return {};

  let customText = '';
  if (settings.supportMessageEnabled) {
    if (input.supportMessageOverride !== null) {
      // An explicitly empty API value suppresses both the app default and the
      // random fallback for this payment; the system reference remains below.
      customText = input.supportMessageOverride;
    } else if (settings.supportMessageTemplate.trim()) {
      customText = settings.supportMessageTemplate.trim();
    } else if (settings.randomMessageEnabled) {
      customText = randomTrakteerSupportMessage();
    }
  }

  const referenceLine = `Support: ${safeApplicationName(input.appName)} | ${input.referenceCode}`;
  return {
    displayName: settings.randomNameEnabled ? randomTrakteerDonorName() : 'Zevo Pay',
    isAnonym: settings.isAnonym,
    isPrivate: settings.isPrivate,
    isShowingEmail: settings.isShowingEmail,
    supportMessage: customText ? `${customText}\n${referenceLine}` : referenceLine,
  };
}
