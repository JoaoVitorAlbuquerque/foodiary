import z from "zod";

export const SignInSchema = z.object({
  email: z.string().min(1, "'email' is required").email("Invalid e-mail"),
  password: z
    .string()
    .min(8, "'password' should be at least 8 characters long"),
});

export type SignInBody = z.infer<typeof SignInSchema>;
