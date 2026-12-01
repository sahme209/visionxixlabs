import { ResetPasswordClient } from "./ResetPasswordClient";

export const metadata = { title: "Reset your password", robots: { index: false } };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <ResetPasswordClient token={typeof token === "string" ? token : null} />;
}
