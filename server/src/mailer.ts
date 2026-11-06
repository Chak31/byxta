import nodemailer from "nodemailer";
import type { Config } from "./config";

export interface Mailer {
  sendCode(to: string, code: string): Promise<void>;
}

export function createMailer(config: Config): Mailer {
  if (!config.smtp) {
    return {
      async sendCode(to, code) {
        console.log(`[dev mail] to=${to} code=${code}`);
      },
    };
  }
  const { smtp } = config;
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: false,
    auth: smtp.user && smtp.pass ? { user: smtp.user, pass: smtp.pass } : undefined,
  });
  return {
    async sendCode(to, code) {
      await transport.sendMail({
        from: config.mailFrom,
        to,
        subject: "Код подтверждения Бухты",
        text: `Ваш код подтверждения: ${code}\nКод действителен 10 минут.`,
      });
    },
  };
}
