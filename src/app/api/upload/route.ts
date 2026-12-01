import { parseRoster } from "@/lib/roster";
import { startRun } from "@/lib/engine";
import { handle, json } from "@/lib/http";

export const maxDuration = 60;

// POST multipart/form-data with the Excel file in field "file" (any file field works),
// or the raw .xlsx bytes as the request body.
export const POST = handle(async (req) => {
  const type = req.headers.get("content-type") || "";
  let buf: Buffer | null = null;
  let name = "upload.xlsx";
  if (type.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return json({ ok: false, status: "REJECTED", errors: ["Could not read the uploaded form data."] }, 400);
    }
    const file = (form.get("file") as File | null) || ([...form.values()].find((v) => typeof v === "object") as File | undefined) || null;
    if (file && typeof file === "object" && "arrayBuffer" in file) {
      buf = Buffer.from(await file.arrayBuffer());
      name = file.name || name;
    }
  } else {
    const ab = await req.arrayBuffer();
    if (ab.byteLength) buf = Buffer.from(ab);
    name = req.headers.get("x-file-name") || name;
  }
  if (!buf || !buf.length) return json({ ok: false, status: "REJECTED", errors: ["No file was uploaded. Send the Excel file in a form field named \"file\"."] }, 400);

  const parsed = parseRoster(buf);
  const result = await startRun(name, parsed);
  return json({ ok: result.status !== "REJECTED", ...result }, result.status === "REJECTED" ? 400 : 200);
});
