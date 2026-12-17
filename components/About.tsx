"use client";

/**
 * Header info button that opens the About dialog: identity, credits, app licence and third-party licences.
 * The header band is the brand inverted (mint with navy text) and stays the same in light and dark.
 */

import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import Collapse from "@mui/material/Collapse";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import { ThemeProvider } from "@mui/material/styles";
import { useState } from "react";
import { SHOW_TUTORIAL_EVENT } from "@/components/Tutorial";
import { useT } from "@/lib/i18n";
import { theme } from "@/theme";

const WEBSITE = "https://meshcore.pt";
const AUTHOR = "João Brázio (kasvoton)";
const THANKS = [
  "César Coelho",
  "Fernando Nunes",
  "José Alves",
  "Liam Cottle",
  "Miguel Bento",
  "Miguel Santos",
  "Paulo Sobrano",
  "Rastislav Vysoky",
  "Rui Macielle",
  "Vasco Silva",
];
// Brand navy and mint from the store graphics; fixed so the band does not follow the OS theme.
const NAVY = "#0e1821";
const MINT = "#2ce8be";
const credits: { name: string; license: string }[] = JSON.parse(process.env.NEXT_PUBLIC_CREDITS ?? "[]");
// One line per licence: "MIT: next, react, …" (Object.groupBy is ES2024; reduce keeps older WebViews happy).
const byLicence = Object.entries(
  credits.reduce<Record<string, string[]>>((acc, c) => ((acc[c.license] ??= []).push(c.name), acc), {}),
);

export function About({ version }: { version: string }): React.ReactElement {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [licencesOpen, setLicencesOpen] = useState(false);
  return (
    <ThemeProvider theme={theme}>
      <IconButton edge="end" color="inherit" aria-label={t("about")} onClick={() => setOpen(true)} sx={{ ml: 0.5 }}>
        <InfoOutlinedIcon />
      </IconButton>
      <Dialog open={open} onClose={() => setOpen(false)} scroll="paper" fullWidth maxWidth="xs" aria-labelledby="about-title">
        <Box sx={{ bgcolor: MINT, color: NAVY, px: 3, py: 3 }}>
          <Box component="img" src="/brand.png" alt="" sx={{ width: 64, height: 64, borderRadius: 3.5, display: "block", mb: 2 }} />
          <Typography id="about-title" variant="h4" component="h2" sx={{ fontWeight: 800, letterSpacing: "-0.02em", lineHeight: 1 }}>
            GFSK DFU
          </Typography>
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", mt: 1, opacity: 0.8 }}>
            {t("version", { version })}
          </Typography>
          <Typography variant="body1" sx={{ mt: 2, maxWidth: "28ch", fontWeight: 500 }}>{t("aboutBody")}</Typography>
          <Link
            href={WEBSITE}
            target="_blank"
            rel="noopener"
            variant="body2"
            sx={{ color: NAVY, display: "inline-flex", alignItems: "center", gap: 0.5, mt: 1 }}
          >
            meshcore.pt<OpenInNewIcon sx={{ fontSize: 14 }} />
          </Link>
        </Box>
        <DialogContent sx={{ pt: 2.5, pb: 1 }}>
          <Typography variant="body2" color="text.secondary">{t("creditAuthor")}</Typography>
          <Typography variant="body1" sx={{ fontWeight: 600, mb: 2.5 }}>{AUTHOR}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t("specialThanks")}</Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mb: 2.5 }}>
            {THANKS.map((name) => (
              <Chip key={name} label={name} size="small" sx={{ borderRadius: 1.5, fontSize: 13 }} />
            ))}
          </Box>
          <Typography variant="caption" component="p" color="text.secondary" sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}>
            {t("appLicence")}
          </Typography>
          <ButtonBase
            onClick={() => setLicencesOpen((v) => !v)}
            aria-expanded={licencesOpen}
            sx={{ width: "100%", justifyContent: "space-between", py: 1, borderRadius: 1, "&:focus-visible": { outline: 2, outlineColor: "primary.main" } }}
          >
            <Typography variant="caption" color="primary" sx={{ fontWeight: 600 }}>{t("openSourceLicences")}</Typography>
            <ChevronRightIcon
              fontSize="small"
              color="primary"
              sx={{ transition: "transform 150ms", transform: licencesOpen ? "rotate(90deg)" : "none" }}
            />
          </ButtonBase>
          <Collapse in={licencesOpen}>
            {byLicence.map(([licence, names]) => (
              <Typography key={licence} variant="caption" component="p" color="text.secondary" sx={{ pb: 0.5 }}>
                <b>{licence}</b>: {names.join(", ")}
              </Typography>
            ))}
          </Collapse>
        </DialogContent>
        <DialogActions sx={{ bgcolor: "background.default", borderTop: 1, borderColor: "divider", px: 2, py: 1.5 }}>
          <Button
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event(SHOW_TUTORIAL_EVENT));
            }}
          >
            {t("showTutorial")}
          </Button>
          <Button onClick={() => setOpen(false)}>{t("close")}</Button>
        </DialogActions>
      </Dialog>
    </ThemeProvider>
  );
}
