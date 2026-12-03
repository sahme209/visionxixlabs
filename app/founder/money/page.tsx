import { MoneyByMonth } from "@/components/founder/MoneyByMonth";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";

export const dynamic = "force-dynamic";

/** Money by calendar month. The layout has already checked that the viewer is the founder. */
export default async function FounderMoneyPage() {
  const now = new Date();
  return <MoneyByMonth data={await readMonthlyMoney(now)} currentMonth={now.toISOString().slice(0, 7)} />;
}
