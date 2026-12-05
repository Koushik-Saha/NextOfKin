import { SeniorMessage } from "@/components/senior/SeniorMessage";
import { seniorPageGuard } from "@/lib/auth/session";
import { getSeniorFirstName } from "@/server/senior";

// Placeholder for Step 12. There is deliberately no "I'm OK" button yet: one that did nothing would
// tell the senior their family knows they are okay when nobody does.
export default async function CheckinPage() {
  const session = await seniorPageGuard({ door: ["link", "day"] });
  const name = await getSeniorFirstName(session);
  return <SeniorMessage title={`Hello, ${name}`} body="Your page is almost ready." />;
}
