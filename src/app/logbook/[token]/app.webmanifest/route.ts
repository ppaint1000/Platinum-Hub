// Makes each log book its own home screen app, opening at its own link.
import { NextResponse } from "next/server";
import { bookByToken } from "@/lib/logbook/store";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const book = await bookByToken(token);
  if (!book) return new NextResponse(null, { status: 404 });
  return NextResponse.json(
    {
      id: `/logbook/${book.key}`,
      name: book.title,
      short_name: book.title,
      start_url: `/logbook/${token}`,
      scope: `/logbook/${token}`,
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#00545f",
      icons: [{ src: `/logbook-${book.key}.png`, sizes: "512x512", type: "image/png" }],
    },
    { headers: { "Content-Type": "application/manifest+json" } }
  );
}
