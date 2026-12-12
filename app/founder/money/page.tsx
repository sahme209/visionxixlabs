import { MoneyByMonth } from "@/components/founder/MoneyByMonth";
import { PaymentRecoveryPanel } from "@/components/founder/PaymentRecoveryPanel";
import { readMonthlyMoney } from "@/lib/founder/founderMoney";
import { readPaymentRecovery } from "@/lib/founder/founderPaymentRecovery";

export const dynamic = "force-dynamic";

/** Money by calendar month and failed payments. The layout has already checked that the viewer is the founder. */
export default async function FounderMoneyPage() {
  const now = new Date();
  const [money, recovery] = await Promise.all([readMonthlyMoney(now), readPaymentRecovery(now)]);
  return (
    <MoneyByMonth data={money} currentMonth={now.toISOString().slice(0, 7)}>
      <PaymentRecoveryPanel data={recovery} />
    </MoneyByMonth>
  );
}
