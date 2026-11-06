import nodemailer from "nodemailer";
import type { Config } from "./config";

export interface Mailer {
  sendCode(to: string, code: string): Promise<void>;
  sendPasswordReset(to: string, link: string): Promise<void>;
}

export function createMailer(config: Config): Mailer {
  if (!config.smtp) {
    return {
      async sendCode(to, code) {
        console.log(`[dev mail] to=${to} code=${code}`);
      },
      async sendPasswordReset(to, link) {
        console.log(`[dev mail] to=${to} reset=${link}`);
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
    async sendPasswordReset(to, link) {
      await transport.sendMail({
        from: config.mailFrom,
        to,
        subject: "Сброс пароля в Бухте",
        text: `Ссылка для сброса пароля: ${link}\nСсылка действительна 1 час. Если вы не запрашивали сброс, просто проигнорируйте письмо.`,
      });
    },
  };
}
