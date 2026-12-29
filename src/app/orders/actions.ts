"use server";

import { requireAppAccess } from "@/lib/auth/requireAppAccess";
import { listResenePrices } from "@/lib/resene/priceApi";

export type StockPrice = { description: string; sizeLitres: number | null; unitPrice: number };

// What we last paid Resene for each product (excl GST), to fill in the price
// on a "From stock" order. The price list itself is admin-only, so it's read
// here for anyone who can use Orders.
export async function stockPricesAction(): Promise<StockPrice[]> {
  await requireAppAccess("orders");
  const r = await listResenePrices();
  const prices = (r.body.prices ?? []) as StockPrice[];
  return prices.map(({ description, sizeLitres, unitPrice }) => ({ description, sizeLitres, unitPrice }));
}
