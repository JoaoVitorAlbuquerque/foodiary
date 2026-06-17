import { promises as fs } from "fs";
import path from "path";

const API_URL = "https://api.shopzion.com.br/meals";
const TOKEN =
  "eyJraWQiOiJkM1RoZ2JHR2x5YzRiTWpwU1h5RkJyeFFBeUJQalU5Y3JmNkUyMjdvS3ZnPSIsImFsZyI6IlJTMjU2In0.eyJzdWIiOiJiNDg4ZDQzOC1lMDYxLTcwYTItZWI0Zi05MDMxZTc3MDgyNWMiLCJpc3MiOiJodHRwczovL2NvZ25pdG8taWRwLnVzLWVhc3QtMS5hbWF6b25hd3MuY29tL3VzLWVhc3QtMV9GMTZzbGM0Z0UiLCJjbGllbnRfaWQiOiIzczZiNDVmMXM4ZjRrOGNqZWtzZjZnNGJzZCIsIm9yaWdpbl9qdGkiOiIxN2FkMzAwOS0xOGUzLTQ1MTItYTU2My1mNTA0NzY3MzFmMTciLCJpbnRlcm5hbElkIjoiM0Y5Y0NOM2hhdXBzVlRORWl5VVFxdmdOSzRIIiwiZXZlbnRfaWQiOiIzNjFmNDUxZC02YTA5LTRmZmMtYmM0OS02ZjllOTNiY2FlYTAiLCJ0b2tlbl91c2UiOiJhY2Nlc3MiLCJzY29wZSI6ImF3cy5jb2duaXRvLnNpZ25pbi51c2VyLmFkbWluIiwiYXV0aF90aW1lIjoxNzgxNzAxMTE3LCJleHAiOjE3ODE3NDQzMTcsImlhdCI6MTc4MTcwMTExNywianRpIjoiYjc5MzQ0NWEtNmRlYi00MDUzLThkNDAtNGJlNDM2OWY1ZWU0IiwidXNlcm5hbWUiOiJiNDg4ZDQzOC1lMDYxLTcwYTItZWI0Zi05MDMxZTc3MDgyNWMifQ.V2whxy6LiHmI1xjdTC6Y9JU2l6IDfAPsl84nnx0HH733YZimoKnF1GsmRcjXEpi-zTeDnOphlTangCL-Fl-5yAYA_lWUGHedt0B8WNjoywHyrLCooJO2Uz_M3Y7-dk7oZQH0ZBqS-PSQWYL8vBcq8anV_RBs_ycOhrlOJRFkVdB7zYJVxd5WgijiE1vvdKzgaa_orhe-77urbU3pm9U7vgGUMpSrx1xxbxS5xYeM1X6KzZ0ynfAP6RezgRRvW0L0_QLoQXNrvndkJ5yRpkbvN-P6UYmLe3W1h5QLL_J2fuMxmr_gnFYNVvdsMHCruv2JZTLUBUyDSgx3NA7X4cTo4g";

interface IPresignResponse {
  uploadSignature: string;
}

interface IPresignDecoded {
  url: string;
  fields: Record<string, string>;
}

async function readFile(
  filePath: string,
  type: "audio/m4a" | "image/jpeg",
): Promise<{
  data: Buffer;
  size: number;
  type: string;
}> {
  console.log(`🔍 Reading file from disk: ${filePath}`);
  const data = await fs.readFile(filePath);
  return {
    data,
    size: data.length,
    type,
  };
}

async function createMeal(
  fileType: string,
  fileSize: number,
): Promise<IPresignDecoded> {
  console.log(
    `🚀 Requesting presigned POST for ${fileSize} bytes of type ${fileType}`,
  );
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ file: { type: fileType, size: fileSize } }),
  });

  if (!res.ok) {
    throw new Error(
      `Failed to get presigned POST: ${res.status} ${res.statusText}`,
    );
  }

  const json = (await res.json()) as IPresignResponse;
  const decoded = JSON.parse(
    Buffer.from(json.uploadSignature, "base64").toString("utf-8"),
  ) as IPresignDecoded;

  console.log("✅ Received presigned POST data");
  return decoded;
}

function buildFormData(
  fields: Record<string, string>,
  fileData: Buffer,
  filename: string,
  fileType: string,
): FormData {
  console.log(
    `📦 Building FormData with ${Object.keys(fields).length} fields and file ${filename}`,
  );
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }
  const blob = new Blob([fileData], { type: fileType });
  form.append("file", blob, filename);
  return form;
}

async function uploadToS3(url: string, form: FormData): Promise<void> {
  console.log(`📤 Uploading to S3 at ${url}`);
  const res = await fetch(url, {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `S3 upload failed: ${res.status} ${res.statusText} — ${text}`,
    );
  }

  console.log("🎉 Upload completed successfully");
}

async function uploadFile(
  filePath: string,
  fileType: "audio/m4a" | "image/jpeg",
): Promise<void> {
  try {
    const { data, size, type } = await readFile(filePath, fileType);
    const { url, fields } = await createMeal(type, size);
    const form = buildFormData(fields, data, path.basename(filePath), type);
    await uploadToS3(url, form);
  } catch (err) {
    console.error("❌ Error during uploadFile:", err);
    throw err;
  }
}

uploadFile(path.resolve(__dirname, "assets", "prf.jpg"), "image/jpeg").catch(
  () => process.exit(1),
);
