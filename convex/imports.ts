import { query } from "./_generated/server";
import { currentUser } from "./lib/authz";

export const list = query({
  args: {},
  handler: async (ctx) => {
    await currentUser(ctx);
    const imports = await ctx.db.query("rawImports").order("desc").collect();
    return imports.map((rawImport) => ({
      _id: rawImport._id,
      kind: rawImport.kind,
      fileName: rawImport.fileName,
      rowCount: rawImport.rowCount,
      rejectedCount: rawImport.rejectedCount,
      _creationTime: rawImport._creationTime,
      rejectedRows: rawImport.rows.filter((row) => row.status === "rejected").map((row) => ({ rowNumber: row.rowNumber, rejectReason: row.rejectReason ?? "Unknown validation error" })),
    }));
  },
});
