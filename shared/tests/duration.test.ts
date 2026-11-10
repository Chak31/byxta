import { check } from "./check";
import { speedupPrice } from "../src/speedup";

// 1 минута = 5 дублонов; неполная минута считается за целую.
check("ускорение: 1 минута стоит 5 дублонов", speedupPrice(60_000) === 5);
check("ускорение: 61 секунда — 2 минуты, 10 дублонов", speedupPrice(61_000) === 10);
check("ускорение: 1 мс — минимум 5 дублонов", speedupPrice(1) === 5);
check("ускорение: уже готово — 0", speedupPrice(0) === 0);
