export interface SupportProviderTeaser {
  id: string;
  name: string;
  description: string;
  markUrl: string;
  markHost: string;
}

// Jajanin uses the favicon URL explicitly supplied by the user; the Treetmi mark is the supplied local image.
// These alternatives are display-only and are not represented as available payment options.
export const supportProviderTeasers: readonly SupportProviderTeaser[] = [
  {
    id: 'saweria',
    name: 'Saweria',
    description: 'Membantu kreator menerima dukungan finansial dari penggemar.',
    markUrl: 'https://saweria.co/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fhomepage_characters.69dc8d12.svg&w=3840&q=75',
    markHost: 'saweria.co',
  },
  {
    id: 'bagibagi',
    name: 'BagiBagi',
    description: 'Platform sawer kreator dengan dukungan yang tampil saat siaran.',
    markUrl: 'https://bagibagi.co/favicon.ico',
    markHost: 'bagibagi.co',
  },
  {
    id: 'sociabuzz',
    name: 'SociaBuzz',
    description: 'Monetisasi kreator melalui dukungan dan penjualan karya digital.',
    markUrl: 'https://storage.sociabuzz.com/storage/landingpage/img/sociabuzz-logo-icon.png',
    markHost: 'storage.sociabuzz.com',
  },
  {
    id: 'tako',
    name: 'Tako',
    description: 'Platform monetisasi kreator dengan fitur hadiah dan siaran langsung.',
    markUrl: 'https://tako.id/favicon.ico',
    markHost: 'tako.id',
  },
  {
    id: 'sangu',
    name: 'Sangu',
    description: 'Donasi untuk streamer dengan notifikasi langsung saat siaran.',
    markUrl: 'https://sangu.id/favicon.ico',
    markHost: 'sangu.id',
  },
  {
    id: 'jajanin',
    name: 'Jajanin',
    description: 'Platform donasi streamer dengan QRIS, alert, dan overlay siaran.',
    markUrl: 'https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://jajanin.id&size=256',
    markHost: 't0.gstatic.com',
  },
  {
    id: 'treetmi',
    name: 'Treetmi',
    description: 'Dukungan kreator live dengan donasi, sesi bermain bersama, dan misi.',
    markUrl: '/provider-logos/treetmi-logo.jpg',
    markHost: 'self',
  },
];
