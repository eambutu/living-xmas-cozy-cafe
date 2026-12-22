import type { Metadata } from "next";
import { IntakeDashboardClient } from "./IntakeDashboardClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Intake Audit Log · Cozy Tavern",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminIntakePage() {
  return <IntakeDashboardClient />;
}
