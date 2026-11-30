import type {Metadata} from 'next';
import { Cormorant_Garamond, Source_Serif_4, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
});

const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  weight: ['400', '600'],
  style: ['normal', 'italic'],
  variable: '--font-source-serif',
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jakarta',
});

export const metadata: Metadata = {
  title: 'MONOLITH — Architectural & Curatorial Monograph',
  description: 'An interactive 3D studio and responsive digital magazine flipbook featuring architectural monographs, multi-column editorial spreads, and realistic paper physics.',
  openGraph: {
    title: 'MONOLITH — Architectural & Curatorial Monograph',
    description: 'An interactive 3D studio and responsive digital magazine flipbook featuring architectural monographs, multi-column editorial spreads, and realistic paper physics.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'MONOLITH — Architectural & Curatorial Monograph',
    description: 'An interactive 3D studio and responsive digital magazine flipbook featuring architectural monographs, multi-column editorial spreads, and realistic paper physics.',
  },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en" className={`${cormorant.variable} ${sourceSerif.variable} ${jakarta.variable}`}>
      <body suppressHydrationWarning className="bg-[#121110] text-[#FBF9F5] antialiased selection:bg-[#9A3412] selection:text-white overflow-hidden">
        {children}
      </body>
    </html>
  );
}
