import { createElement, type ReactElement } from "react";
import { NextResponse } from "next/server";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { LogBookPdf } from "@/lib/logbook/pdf";
import { loadBook } from "@/lib/logbook/store";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const data = await loadBook((await params).token);
  if (!data) return new NextResponse("This link no longer works.", { status: 404 });
  const pdf = await renderToBuffer(createElement(LogBookPdf, { data }) as ReactElement<DocumentProps>);
  return new NextResponse(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${data.book.title.replace(/'/g, "")}.pdf"`, "Cache-Control": "no-store" },
  });
}
