import { promises as fs } from "fs";
import path from "path";

const API_URL = "https://api.shopzion.com.br/meals";
const TOKEN =
  "eyJraWQiOiJkM1RoZ2JHR2x5YzRiTWpwU1h5RkJyeFFBeUJQalU5Y3JmNkUyMjdvS3ZnPSIsImFsZyI6IlJTMjU2In0.eyJzdWIiOiIyNDE4MDQ5OC0yMGExLTcwZTEtNzZhMy0yMGNlMTI4MDg2M2QiLCJpc3MiOiJodHRwczovL2NvZ25pdG8taWRwLnVzLWVhc3QtMS5hbWF6b25hd3MuY29tL3VzLWVhc3QtMV9GMTZzbGM0Z0UiLCJjbGllbnRfaWQiOiIzczZiNDVmMXM4ZjRrOGNqZWtzZjZnNGJzZCIsIm9yaWdpbl9qdGkiOiIwZTJjYmRhMi0wMTdkLTRmYTYtODJlZi04NmRlYzNhZjk1ZjAiLCJpbnRlcm5hbElkIjoiM0ZKTlRVZ0VnanQwSHo0T2NxZDRyWEJaaGtsIiwiZXZlbnRfaWQiOiI0YTk0MzhhNy0yNjVjLTQxYjYtYTJiMS0yYTExYjA1MDEwNjAiLCJ0b2tlbl91c2UiOiJhY2Nlc3MiLCJzY29wZSI6ImF3cy5jb2duaXRvLnNpZ25pbi51c2VyLmFkbWluIiwiYXV0aF90aW1lIjoxNzgxNzg5MjIwLCJleHAiOjE3ODE4MzI0MjAsImlhdCI6MTc4MTc4OTIyMCwianRpIjoiMDU2OGU4MWUtNDI5ZC00MzNlLThmYzAtYzFmYTk2ZDYzZGRjIiwidXNlcm5hbWUiOiIyNDE4MDQ5OC0yMGExLTcwZTEtNzZhMy0yMGNlMTI4MDg2M2QifQ.IbOvoj8pLqtoKwksNnAIedgS-NKjsrwPbHxrnI-gwprwLr8-00B-5_xV1j1y-odMuQckKAwVa13M1Bf32MEfr6Rplovmwo_IcNtcck2S_yeq9xRRUJ75E4ARSC83NE5aLNrq0YmChSBetYl3c_V9gZVUvaXi_jtJ1lJYVShWLu7N6xXQApS2NmnygeEwXF7NJ-hIcm58jFZMlMwAX1wAgfjmR1JP2K22EXXDoBCiV9QBj0cst0wrPn7DonKJTgH_38WS5QMUDG8aeunLu8LbDyFJhFqxyeuo_3BVcqywONQYO7BEBMHGy9R0MS8jPspqiks4lSTjBNlQJNm4VrkEEw";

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

uploadFile(path.resolve(__dirname, "assets", "audio.m4a"), "audio/m4a").catch(
  () => process.exit(1),
);
