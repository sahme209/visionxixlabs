import { permanentRedirect } from "next/navigation";

/** Retired page: its agent-inventory story no longer matches the product. The product page explains V19 today. */
export default function RetiredPage() {
  permanentRedirect("/product");
}
