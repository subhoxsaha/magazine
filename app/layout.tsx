import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Synapse — Dept. of ECE, KGEC Annual Magazine',
  description:
    'The annual technical and literary periodical of the Department of Electronics and Communication Engineering at Kalyani Government Engineering College, featuring an interactive 3D flipbook reader.',
  openGraph: {
    title: 'Synapse — Dept. of ECE, KGEC Annual Magazine',
    description:
      'Explore student research in VLSI, signal processing, embedded systems, and creative writing in an interactive 3D digital magazine.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Synapse — Dept. of ECE, KGEC Annual Magazine',
    description:
      'Explore student research in VLSI, signal processing, embedded systems, and creative writing in an interactive 3D digital magazine.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#060A12',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Source+Serif+4:wght@400;600&family=Space+Grotesk:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        suppressHydrationWarning
        className="bg-[#060A12] text-[#FBF9F5] antialiased selection:bg-[#38bdf8]/30 selection:text-white overflow-hidden"
      >
        {children}
      </body>
    </html>
  );
}
