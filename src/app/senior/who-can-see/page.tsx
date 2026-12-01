import { SeniorMessage } from "@/components/senior/SeniorMessage";
import { seniorPageGuard } from "@/lib/auth/session";

// Placeholder for Step 14.
export default async function WhoCanSeePage() {
  await seniorPageGuard({}, "/senior/code");
  return <SeniorMessage title="Who can see my info?" body="This page is almost ready." />;
}
