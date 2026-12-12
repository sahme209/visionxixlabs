import { redirect } from "next/navigation";

// No customer stories yet; our own release record is the honest proof we can show.
export default function CustomersRedirect(): never {
  redirect("/proof");
}
