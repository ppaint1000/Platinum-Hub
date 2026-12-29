import { OrderForm } from "@/components/orders/OrderForm";

// ?stock=1 starts with "From stock" ticked.
export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ stock?: string }> }) {
  const { stock } = await searchParams;
  return <OrderForm key={stock ?? ""} startFromStock={stock === "1"} />;
}
