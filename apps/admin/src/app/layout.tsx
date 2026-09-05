import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'EB Admin', template: '%s · EB Admin' },
  description: 'Internal support desk for the EB app. Runs locally only.',
};

// No `next/font/google`: fonts are a system stack (globals.css) so `next build`
// needs no network, which is what CI's unset-env build requires (R1).
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
