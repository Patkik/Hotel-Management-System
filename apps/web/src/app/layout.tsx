import type { Metadata } from 'next';
import { Bitter, Source_Sans_3 } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';

const bitter = Bitter({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-bitter',
});

const sourceSans = Source_Sans_3({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-source-sans',
});

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('hms-theme');var d=t==='dark'||(t!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d){document.documentElement.classList.add('dark');}else{document.documentElement.classList.remove('dark');}}catch(e){}})();`;

export const metadata: Metadata = {
  title: 'Casa Mabini HMS | Front Desk & Operations',
  description:
    'Deterministic, staff-only floor-plan and room-visualization Hotel Management System.',
  icons: {
    icon: '/favicon.svg',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bitter.variable} ${sourceSans.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          id="hms-theme-init"
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      <body className="min-h-screen bg-canvas text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
