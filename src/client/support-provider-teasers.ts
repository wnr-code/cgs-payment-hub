export interface SupportProviderTeaser {
  id: string;
  name: string;
  markUrl: string;
  markHost: string;
  phase: 'Kandidat awal' | 'Eksplorasi lanjutan';
}

// Jajanin uses the favicon URL explicitly supplied by the user; the Treetmi mark is the supplied local image.
// The cards are deliberately presentation-only; a mark is not evidence of an integration.
export const supportProviderTeasers: readonly SupportProviderTeaser[] = [
  {
    id: 'saweria',
    name: 'Saweria',
    markUrl: 'https://saweria.co/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fhomepage_characters.69dc8d12.svg&w=3840&q=75',
    markHost: 'saweria.co',
    phase: 'Kandidat awal',
  },
  {
    id: 'bagibagi',
    name: 'BagiBagi',
    markUrl: 'https://bagibagi.co/favicon.ico',
    markHost: 'bagibagi.co',
    phase: 'Kandidat awal',
  },
  {
    id: 'sociabuzz',
    name: 'SociaBuzz',
    markUrl: 'https://storage.sociabuzz.com/storage/landingpage/img/sociabuzz-logo-icon.png',
    markHost: 'storage.sociabuzz.com',
    phase: 'Eksplorasi lanjutan',
  },
  {
    id: 'tako',
    name: 'Tako',
    markUrl: 'https://tako.id/favicon.ico',
    markHost: 'tako.id',
    phase: 'Eksplorasi lanjutan',
  },
  {
    id: 'sangu',
    name: 'Sangu',
    markUrl: 'https://sangu.id/favicon.ico',
    markHost: 'sangu.id',
    phase: 'Eksplorasi lanjutan',
  },
  {
    id: 'jajanin',
    name: 'Jajanin',
    markUrl: 'https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://jajanin.id&size=256',
    markHost: 't0.gstatic.com',
    phase: 'Eksplorasi lanjutan',
  },
  {
    id: 'treetmi',
    name: 'Treetmi',
    markUrl: '/provider-logos/treetmi-logo.jpg',
    markHost: 'self',
    phase: 'Eksplorasi lanjutan',
  },
];
