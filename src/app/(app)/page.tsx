import { redirect } from "next/navigation";
import { currentUser, HOME } from "@/lib/session";

export default async function Home() {
  const me = await currentUser();
  redirect(me ? HOME[me.role] : "/login");
}
