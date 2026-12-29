// A vehicle log book. No sign-in: the private link is the key (see
// supabase/logbooks.sql), and it only ever opens its own book.
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { LogBook } from "@/components/logbook/LogBook";
import { bookByToken, loadBook } from "@/lib/logbook/store";

export const dynamic = "force-dynamic";
export const viewport: Viewport = { themeColor: "#00545f", viewportFit: "cover" };

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const book = await bookByToken(token);
  if (!book) return { title: "Log book" };
  return {
    title: book.title,
    description: "Vehicle log book",
    manifest: `/logbook/${token}/app.webmanifest`,
    appleWebApp: { capable: true, title: book.title, statusBarStyle: "default" },
    icons: { icon: `/logbook-${book.key}.png`, apple: `/logbook-${book.key}.png` },
    referrer: "no-referrer",
  };
}

export default async function LogBookPage({ params }: Props) {
  const { token } = await params;
  const data = await loadBook(token);
  if (!data) notFound();
  return <LogBook token={token} initial={data} />;
}
