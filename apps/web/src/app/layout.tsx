import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  title: 'Casa Mabini HMS — Front Desk & Operations',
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
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-[#FAF9F7] text-[#111827] antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
