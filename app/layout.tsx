import type {Metadata} from 'next';
import './globals.css';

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
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Source+Serif+4:wght@400;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body suppressHydrationWarning className="bg-[#121110] text-[#FBF9F5] antialiased selection:bg-[#9A3412] selection:text-white overflow-hidden">
        {children}
      </body>
    </html>
  );
}
