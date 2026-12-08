import type { Metadata } from 'next';
import '@fontsource-variable/geist';
import './globals.css';

export const metadata: Metadata = {
  title: 'Soi 62 | Bangkok Envelope',
  description: 'An editable zoning and massing study for deed 3128 in Wang Thonglang, Bangkok.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
