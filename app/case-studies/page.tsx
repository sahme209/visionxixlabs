import { redirect } from "next/navigation";

// No customer case studies yet; our own release record is the honest proof we can show.
export default function CaseStudiesRedirect(): never {
  redirect("/proof");
}
