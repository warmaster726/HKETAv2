/**
 * MTR line identity as the app shows it: the colour and the name key for each line code.
 * Shared by the rail screen and the trip planner so a line looks the same everywhere.
 */
import type { MessageKey } from "./i18n.js";

export const MTR_LINE_PRESENTATION: Record<string, { message: MessageKey; color: string }> = {
  AEL: { message: "rail.line.ael", color: "#00888A" },
  DRL: { message: "rail.line.drl", color: "#F550A6" },
  EAL: { message: "rail.line.eal", color: "#5EB6E4" },
  ISL: { message: "rail.line.isl", color: "#0072CE" },
  KTL: { message: "rail.line.ktl", color: "#00A94F" },
  SIL: { message: "rail.line.sil", color: "#B5BD00" },
  TCL: { message: "rail.line.tcl", color: "#F7943E" },
  TKL: { message: "rail.line.tkl", color: "#7B2D8E" },
  TML: { message: "rail.line.tml", color: "#923011" },
  TWL: { message: "rail.line.twl", color: "#ED1B2F" },
};
