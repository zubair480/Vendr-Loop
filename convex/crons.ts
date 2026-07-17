import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("spend discovery", { seconds: 30 }, internal.scheduledJobs.spendDiscovery);
crons.interval("usage analysis", { seconds: 30 }, internal.scheduledJobs.usageAnalysis);
crons.interval("renewal radar", { seconds: 30 }, internal.scheduledJobs.renewalRadar);
crons.interval("follow-up sweep", { seconds: 30 }, internal.scheduledJobs.followUpSweep);
crons.interval("approval expiry sweep", { minutes: 1 }, internal.scheduledJobs.approvalExpirySweep);

export default crons;
