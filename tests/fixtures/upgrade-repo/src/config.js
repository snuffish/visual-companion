import "dotenv/config";
import { z } from "zod";

const Env = z.object({ PORT: z.coerce.number().default(3000) });

export const config = Env.parse(process.env);
