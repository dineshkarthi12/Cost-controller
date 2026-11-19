/* Ready-made material list: Paint. See materials.ts for how the list and its rates are used. */
import { p, type PresetItem } from './materialPreset.js';

export const PAINT_PRESETS: PresetItem[] = [
  // ── Paint – Primers, Putty & Plaster ────────────────────────────
  ...p('Paint – Primers, Putty & Plaster', 'LTR', [
    ['PNT-PRIMINT', 'Interior Primer', 140],
    ['PNT-PRIMEXT', 'Exterior Primer', 210],
    ['PNT-REDOXIDE', 'Red Oxide Metal Primer', 210],
    ['PNT-PRIMALKALI', 'Alkali-resistant Primer', 220],
    ['PNT-PRIMCEMENT', 'Cement Primer (solvent based)', 170],
    ['PNT-WPBASECOAT', 'Exterior Waterproof Base Coat', 280],
    ['PNT-ZINCPRIMER', 'Zinc Phosphate Primer', 300],
    ['PNT-EPOXYPRIMER', 'Epoxy Primer', 520],
    ['PNT-ZINCRICH', 'Zinc-rich Epoxy Primer', 950],
    ['PNT-ANTIFUNGAL', 'Anti-fungal Wall Solution', 260],
    ['PNT-DAMPPRIMER', 'Damp-proof Primer', 260],
    ['PNT-SEALERINT', 'Interior Wall Sealer (water based)', 180],
  ]),
  ...p('Paint – Primers, Putty & Plaster', 'KG', [
    ['PNT-PUTTY', 'Wall Putty', 21, 'White cement based'],
    ['PNT-POP', 'Plaster of Paris (POP)', 14],
    ['PNT-ACRYLICPUTTY', 'Acrylic Wall Putty', 75],
    ['PNT-CRACKFILL', 'Crack Filler (acrylic)', 140],
  ]),
  ...p('Paint – Primers, Putty & Plaster', 'BAG', [
    ['PNT-GYPPLAST', 'Gypsum Plaster', 420, '25 kg bag'],
  ]),

  // ── Paint – Emulsions & Distempers ──────────────────────────────
  ...p('Paint – Emulsions & Distempers', 'LTR', [
    ['PNT-EMULINT', 'Interior Emulsion Paint', 260],
    ['PNT-EMULEXT', 'Exterior Emulsion Paint', 340],
    ['PNT-TEXTURE', 'Texture Paint (exterior)', 150],
    ['INT-PNT-LUSTRE', 'Lustre / Metallic Paint', 650],
    ['PNT-EMULINT-ECO', 'Interior Emulsion (economy)', 170],
    ['PNT-EMULINT-PREM', 'Interior Emulsion (premium)', 340],
    ['PNT-EMULINT-LUX', 'Interior Emulsion (luxury, washable sheen)', 520],
    ['PNT-EMULEXT-ECO', 'Exterior Emulsion (economy)', 230],
    ['PNT-EMULEXT-PREM', 'Exterior Emulsion (premium)', 420],
    ['PNT-EMULEXT-LUX', 'Exterior Emulsion (luxury, elastomeric)', 560],
    ['PNT-COOLROOF', 'Cool Roof Coating (solar reflective)', 340],
    ['PNT-STAINER', 'Universal Stainer (tinter)', 650],
    ['PNT-CLEARCOAT', 'Clear Protective Coat (stone / brick)', 450],
    ['PNT-CEILINGWHITE', 'Ceiling White Emulsion', 150],
    ['PNT-ANTIBACTERIAL', 'Anti-bacterial Interior Emulsion', 460],
    ['PNT-ANTICARB', 'Anti-carbonation Coating', 480],
    ['PNT-FLOORPAINT', 'Floor Paint (cement floors)', 380],
  ]),
  ...p('Paint – Emulsions & Distempers', 'KG', [
    ['PNT-DISTEMPER', 'Oil-Bound Distemper', 95],
    ['PNT-CEMENTPAINT', 'Cement Paint', 55],
    ['PNT-ACRYLICDIST', 'Acrylic Distemper', 80],
    ['PNT-LIME', 'Lime Wash', 15],
    ['PNT-TEXTUREKG', 'Exterior Texture Coating (roller / rustic)', 95],
    ['PNT-STUCCO', 'Stucco / Metallic Texture Finish', 450],
  ]),

  // ── Paint – Enamels & Coatings ──────────────────────────────────
  ...p('Paint – Enamels & Coatings', 'LTR', [
    ['PNT-ENAMEL', 'Synthetic Enamel Paint', 300],
    ['PNT-EPOXY', 'Epoxy Paint', 650],
    ['PNT-ROADMARK', 'Road Marking Paint', 260],
    ['PNT-ENAMEL-SATIN', 'Satin Enamel', 360],
    ['PNT-ENAMEL-PU', 'PU Enamel', 520],
    ['PNT-PUTOP', 'PU Top Coat (metal)', 650],
    ['PNT-ALUPAINT', 'Aluminium Paint (heat-resistant)', 420],
    ['PNT-BITUMEN', 'Bituminous Black Paint', 180],
    ['PNT-FIRERETARD', 'Fire-retardant Paint', 750],
    ['PNT-CHLORRUBBER', 'Chlorinated Rubber Paint', 480],
    ['PNT-COALTAR', 'Coal Tar Epoxy (anti-corrosive)', 450],
  ]),
  ...p('Paint – Enamels & Coatings', 'KG', [
    ['PNT-INTUMESCENT', 'Intumescent Paint (structural steel)', 1100],
  ]),
  ...p('Paint – Enamels & Coatings', 'SQM', [
    ['PNT-PUFLOOR', 'PU Floor Coating (system)', 1300],
  ]),
  ...p('Paint – Enamels & Coatings', 'NOS', [
    ['PNT-SPRAY', 'Aerosol Spray Paint', 220, '400 ml'],
  ]),

  // ── Paint – Wood Finishes ───────────────────────────────────────
  ...p('Paint – Wood Finishes', 'LTR', [
    ['PNT-WOODPRIMER', 'Wood Primer', 220],
    ['PNT-PUPOLISH', 'PU Wood Polish', 520],
    ['INT-PNT-STAIN', 'Wood Stain', 480],
    ['INT-PNT-MELAMINE', 'Melamine Polish', 420],
    ['INT-PNT-LACQUER', 'NC Lacquer', 380],
    ['INT-PNT-SEALER', 'Sanding Sealer', 320],
    ['PNT-VARNISH', 'Clear Varnish', 380],
    ['PNT-FRENCH', 'French Polish (spirit)', 320],
    ['PNT-WOODPU-EXT', 'Exterior PU Wood Finish', 780],
    ['PNT-PUMATT', 'PU Matt Wood Finish (2K)', 560],
    ['PNT-PUGLOSS', 'PU Gloss Wood Finish (2K)', 580],
    ['PNT-PUSEALER', 'PU Sealer', 420],
    ['PNT-WOODOIL', 'Teak / Wood Oil', 520],
    ['PNT-POLYESTER', 'Polyester Wood Finish', 650],
  ]),
  ...p('Paint – Wood Finishes', 'KG', [
    ['PNT-WAX', 'Wax Polish', 450],
  ]),

  // ── Paint – Tools & Sundries ────────────────────────────────────
  ...p('Paint – Tools & Sundries', 'LTR', [
    ['PNT-THINNER', 'Thinner', 140],
    ['PNT-NCTHINNER', 'NC Thinner', 150],
    ['PNT-EPOXYTHINNER', 'Epoxy Thinner', 220],
    ['PNT-TURPENTINE', 'Mineral Turpentine Oil', 120],
  ]),
  ...p('Paint – Tools & Sundries', 'NOS', [
    ['PNT-SANDPAPER', 'Sand Paper / Emery Paper', 12],
    ['PNT-MASKTAPE', 'Masking Tape (roll)', 45],
    ['PNT-ROLLER', 'Paint Roller', 220],
    ['PNT-BRUSH', 'Paint Brush', 120],
    ['PNT-KNIFE', 'Putty Knife / Blade', 60],
    ['PNT-SPRAYGUN', 'Paint Spray Gun', 1800],
    ['PNT-ROLLERTEXT', 'Texture Roller', 380],
    ['PNT-TRAY', 'Paint Tray', 120],
    ['PNT-SCRAPER', 'Wall Scraper', 90],
    ['PNT-POLE', 'Roller Extension Pole', 450],
    ['PNT-MASKFILM', 'Pre-taped Masking Film (roll)', 180],
  ]),
  ...p('Paint – Tools & Sundries', 'SQM', [
    ['PNT-DROPSHEET', 'Drop Cloth / Protection Sheet', 20],
  ]),
];
