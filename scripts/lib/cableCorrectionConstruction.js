// Construction changes from gallery reviews, keyed by SKU suffix.
const reviewedCorrections = {
  "7437": ["tapes inner polymer-fill no-screen", "Nineteen black-insulated copper cores in a twisted bundle, filler, intermediate protective sheath, overlapping steel tape armour and black LS jacket. No wire armour."],
  "7236": ["screen tinned no-armor", "One stranded tinned copper core, individual polymer insulation and an exposed outer metallic screening braid. No outer polymer jacket or armour."],
  "2824": ["screen fire no-armor", "Seven black PVC-insulated copper cores, each with an exposed mica tape step under its insulation, twisted bundle, common metallic screen and black LS jacket. No armour."],
  "7408": ["tapes inner polymer-fill no-screen", "Five colour-insulated copper cores, interstitial filler, intermediate protective sheath, overlapping steel tape armour and black LS jacket. No wire armour."],
  "0962": ["fire polymer-fill no-screen no-armor", "Three copper cores. Show a distinct short axial step of pale mica tape directly around each copper conductor and beneath its coloured PVC insulation. Place interstitial polymer filler inside the cut face of the black PVC LS jacket. No screen or armour."],
  "7866": ["screen pairs no-armor", "Eight copper cores in four visibly twisted colour-coded Cat.5 pairs, polyethylene insulation, one common foil screen, polymer jacket."],
  "8033": ["pairs hf no-screen no-armor", "Four copper cores in two visibly twisted pairs, coloured HF insulation and common HF jacket."],
  "7670": ["wires inner polymer-fill no-screen", "Three copper cores, coloured polymer insulation, filler, inner protective sheath, round steel-wire armor, black LS jacket."],
  "7548": ["screen pairs no-armor", "Eight copper cores in four visibly twisted pairs, common foil screen, black LS jacket."],
  "7599": ["screen pairs wires inner over", "Twenty copper cores in ten visibly twisted pairs, overall foil screen, intermediate polymer sheath, round steel-wire armor and black jacket."],
  "5448": ["single white", "One copper core and a single white polymer insulation layer in direct contact with the conductor."],
  "3836": ["paper metal tapes bedding", "Three sector-shaped aluminium conductors, impregnated individual and belt paper insulation, smooth aluminium hermetic sheath, protective bedding, steel tape armour, outer serving."],
  "7611": ["tapes inner polymer-fill no-screen", "Nineteen insulated copper cores, filler, inner polymer sheath, overlapping steel tape armour, black LS jacket."],
  "7056": ["hf no-screen no-armor polymer-fill", "Five copper cores, coloured HF insulation, filler and HF jacket without metallic layers."],
  "7018": ["paper metal lead tapes bedding", "Three aluminium cores with impregnated paper insulation and separate paper belt, smooth lead sheath, protective bedding, steel tape armour and outer serving."],
  "7594": ["tapes inner polymer-fill no-screen", "Fourteen insulated copper cores, filler, intermediate polymer sheath, steel tape armour and black LS jacket."],
  "6938": ["screen pairs wires inner over", "Two visibly twisted copper pairs, common screen, intermediate polymer sheath, distinct round steel-wire armour, black jacket."],
  "7058": ["no-screen no-armor", "Nineteen individually insulated copper cores in a common polymer jacket, with no metal screen."],
  "7026": ["screen xlpe no-armor", "One stranded copper conductor, inner dark semiconducting screen, pale XLPE, outer dark semiconducting screen, separate copper-wire-and-binding-tape screen assembly, black LS sheath."],
  "5318": ["screen pairs fire wires inner over", "Eight copper cores, individual mica barriers and coloured insulation, four twisted pairs, overall screen, intermediate polymer sheath, round wire armor, black LS jacket."],
  "5418": ["single black", "One copper conductor with a single black polymer insulation layer. Remove the extra outer sleeve."],
  "1827": ["screen pairs wires inner over", "Two twisted copper pairs, overall screen, intermediate polymer sheath, round steel-wire armor, black LS jacket."],
  "7598": ["screen pairs wires inner over", "Twenty-four copper cores in twelve visibly twisted pairs, common foil screen, intermediate polymer sheath, round steel-wire armor and black LS jacket."],
  "8078": ["aluminium no-screen no-armor", "One bare stranded aluminium bundle. No insulation, sheath, screen or armour."],
  "7849": ["screen pairs hf wires inner over", "Five twisted copper pairs, overall screen, intermediate HF sheath, round steel-wire armor, black HF jacket."],
  "7841": ["screen pairs wires inner over", "Eight visibly twisted copper pairs, common screen, intermediate polymer sheath, round steel-wire armour and black LS jacket."],
  "7586": ["screen pairs hf no-armor", "Five twisted copper pairs, exactly one common metallic screen, outer HF jacket."],
  "7175": ["screen core-screen xlpe tapes inner polymer-fill", "Three stranded aluminium cores with separate inner semiconductor, XLPE, outer semiconductor and metallic screen around each, filler, intermediate sheath, steel tape armour and black outer sheath."],
  "2943": ["screen pairs no-armor", "Fourteen visibly twisted copper pairs, one common metallic screen and outer polymer jacket. No steel tape armour."],
  "2298": ["screen pairs no-armor", "Eight twisted copper pairs with polyethylene insulation, overall foil screen, polymer jacket. Keep the drain wire concealed."],
  "4740": ["aluminium no-screen no-armor", "Three equally large stranded aluminium phases and one thinner insulated stranded aluminium-alloy neutral in an open twisted bundle. Each has its own black XLPE insulation. No common jacket."],
  "4731": ["aluminium no-screen no-armor", "Three equally sized stranded aluminium phases and one larger stranded aluminium-alloy neutral in an open twisted bundle. Each core has individual black XLPE insulation. No common jacket."],
  "5416": ["single brown", "One copper conductor in one brown polymer insulation layer, without an additional jacket."],
  "7550": ["pairs fire hf wires inner", "Four individually insulated copper cores with fire barriers, two twisted pairs, intermediate sheath, round steel-wire armour and outer HF sheath."],
  "3887": ["paper metal no-armor", "Three aluminium cores with individual and belt paper insulation with non-draining impregnation, hermetic aluminium sheath, and PVC jacket. No armour."],
  "3889": ["paper metal lead tapes bedding", "Three aluminium cores with individual and belt paper insulation with non-draining impregnation, lead sheath, protective bedding, steel tape armour and outer serving."],
  "7674": ["screen fire no-armor", "Seven copper cores with individual fire barriers and coloured insulation, overall screen and LS jacket. No armour."],
  "5317": ["screen pairs fire wires inner over", "Six individually fire-protected copper cores in three twisted pairs, overall screen, intermediate sheath, round wire armour and LS jacket."],
  "3874": ["paper metal lead tapes bedding", "Four aluminium cores with individual and belt impregnated paper insulation, lead sheath, protective bedding, steel tape armour and outer serving."],
  "3840": ["paper metal tapes bedding no-jacket", "Three aluminium cores with individual and belt impregnated paper insulation, aluminium sheath, protective bedding and non-combustible tape armour. No additional outer serving."],

  "1845": ["screen wires fire inner over polymer-fill", "14 copper cores with mica and insulation, filler, common screen, polymer bedding, round wire armour and LS jacket"],
  "1726": ["screen pair-screen pairs wires fire inner over", "19 individually screened twisted pairs, mica on each core, common screen, protective bedding, wire armour and LS jacket"],
  "1721": ["screen wires inner over polymer-fill", "19 insulated copper cores, filler, common screen, protective bedding, round wire armour and jacket"],
  "1718": ["screen wires inner over pairs polymer-fill", "Four twisted copper pairs, filler, common screen, bedding, round wire armour and LS jacket"],
  "1695": ["screen wires inner over pairs", "Eight insulated copper cores in four twisted pairs, common screen, bedding, wire armour and jacket"],
  "7410": ["polymer-fill no-screen no-armor", "Seven insulated copper cores, filler and LS jacket"],
  "1482": ["screen fire polymer-fill no-armor", "27 copper cores with mica and insulation, filler, common screen and LS jacket"],
  "1481": ["screen wires fire inner over pairs", "Eight twisted pairs with mica on each core, common screen, bedding, wire armour and LS jacket"],
  "1480": ["screen wires fire inner over pairs", "Five twisted pairs with mica on each core, common screen, bedding, wire armour and LS jacket"],
  "1478": ["fire pairs no-screen no-armor", "One insulated twisted copper pair with individual mica and LS jacket. Keep only documented nonmetallic protection"],
  "1475": ["screen core-screen fire hf polymer-fill no-armor", "14 individually screened insulated copper cores with mica, filler and HF jacket. No overall screen"],
  "1474": ["screen core-screen fire hf wires inner polymer-fill", "Four individually screened insulated copper cores with mica, filler, bedding, wire armour and HF jacket. No overall screen"],
  "1468": ["screen wires inner over pairs", "Nine twisted copper pairs, common screen, bedding, round wire armour and jacket"],
  "1458": ["screen wires inner over", "Two insulated copper cores, common screen, bedding, round wire armour and jacket"],
  "1352": ["polymer-fill inner no-screen no-armor", "14 insulated copper cores, filler, inner polymer sheath and outer LS jacket"],
  "1566": ["screen wires inner over pairs", "Seven twisted copper pairs, common screen, distinct intermediate polymer sheath, wire armour and LS jacket"],
  "1562": ["screen wires fire inner over", "Four insulated copper cores with mica, common screen, distinct intermediate polymer sheath, wire armour and LS jacket"],
  "1561": ["screen wires fire inner over", "19 insulated copper cores with mica, common screen, distinct intermediate polymer sheath, wire armour and LS jacket"],
  "1366": ["screen pair-screen pairs polymer-fill no-armor", "Three individually screened copper pairs, filler, common screen and LS jacket"],
  "1496": ["pairs polymer-fill no-screen no-armor", "Three insulated twisted copper pairs, filler and LS jacket"],
  "1490": ["screen pair-only pairs hf wires inner polymer-fill", "20 individually screened twisted copper pairs, filler, bedding, wire armour and HF jacket. No overall screen"],
  "1486": ["screen wires fire inner over", "Seven copper cores with mica and insulation, common screen, bedding, wire armour and LS jacket"],
  "1484": ["screen fire no-armor", "Five insulated copper cores with mica, common screen and LS jacket"],
  "7844": ["screen fire pairs polymer-fill no-armor", "Four twisted copper pairs with mica on each core, filler, common foil screen and LS jacket"],
  "7843": ["screen fire pairs polymer-fill no-armor", "Two twisted copper pairs with mica on each core, filler, common foil screen and LS jacket"],
  "1329": ["screen wires inner over pairs polymer-fill", "Exactly 16 twisted pairs of 32 individually insulated copper cores. Show the steps in this radial and axial order from the exposed pairs outward: interstitial polymer filler, thin common foil screen, matte intermediate polymer sheath directly over that screen, separate round steel-wire armour, then black LS jacket. The screen is the metallic step nearest the exposed pairs; the intermediate sheath separates it from the wire armour."],
  "1714": ["screen tapes inner over pairs bedding", "15 twisted copper pairs, common screen, intermediate sheath, bedding, tape armour and LS jacket"],
  "1432": ["screen pair-screen tapes inner over pairs polymer-fill", "Exactly 30 twisted pairs of 60 individually insulated copper cores. Expose an individual thin screen around each pair, then a separate common screen around the full assembled core, then intermediate polymer sheath, overlapping steel-tape armour and black LS jacket. Keep the two screen scopes visually distinct from the armour."],
  "1422": ["screen inner over pairs", "Five twisted copper pairs, common screen, intermediate sheath, BM armour as in the current profile, outer jacket"],
  "1333": ["fire hf inner polymer-fill", "Three copper cores with individual mica barriers and coloured halogen-free insulation, polymer filler, intermediate halogen-free polymer sheath, a separate neutral schematic mechanical-protection band representing Ko armour, then a black halogen-free outer jacket. Keep each step distinct; do not depict overlapping steel tapes or invent the weave or lay of the armour."],
  "1368": ["screen pair-screen pairs fire wires inner over", "Expose individual screens around all twelve twisted pairs, a separate overall screen, polymer bedding, round wire armor and black LS jacket. Show mica on each core."],
  "1376": ["screen core-screen fire hf polymer-fill no-armor", "Show continuous close-fitting cylindrical screens along each of ten insulated cores from inside the jacket to the stripping step, with clearly visible axial length and no detached rings, mica beneath each insulation and interstitial filler. No overall screen."],
  "0893": ["flat fire no-screen no-armor", "Two solid copper cores side by side in a flat oval black LS jacket with PVC insulation and individual mica steps."],
  "0676": ["screen tapes inner over", "Expose separate overall screen, polymer protection, steel tape armor and LS jacket."],
  "6783": ["screen tapes inner over", "Expose separate overall screen, polymer protection, steel tape armor and outer protective jacket around a single insulated copper conductor."],
  "0320": ["aluminium no-armor", "Three large and one smaller aluminium conductors. Show the relative size of the smaller conductor, individual polymer insulation and a common jacket."],
  "0287": ["xlpe screen pe wrap no-armor", "Expose each concentric step separately: stranded aluminium, dark inner semiconductive sleeve, thick pale XLPE, dark outer semiconductive sleeve, waterblocking wrap, continuous metallic wire-and-tape screening assembly and reinforced PE jacket."],
  "4234": ["quads pe metal wrap no-armor", "Seven twisted quartets, polyethylene insulation, binder, smooth hermetic aluminium sheath and PE jacket."],
  "7270": ["tapes inner wrap", "Sixteen copper conductors, individual insulation, binder, PVC inner sheath, bedding and overlapping steel tape armor without an external serving."],
  "7275": ["quads pe metal wrap tapes bedding", "Seven twisted quartets, polyethylene insulation, binder, hermetic aluminium sheath, bedding, overlapping steel tapes and PE outer jacket."],
  "4219": ["quads metal lead wrap tapes bedding", "Four twisted quartets, cord-polystyrene insulation, binder, smooth lead sheath, bedding, overlapping steel tapes and outer protective serving."],
  "7600": ["screen wires inner over", "Twenty insulated copper conductors, overall screen, separate protective polymer layer, round wire armor and LS jacket."],
  "5385": ["screen polymer-fill hf no-armor", "Eighteen insulated conductors, filler, overall screen and HF jacket."],
  "5381": ["screen polymer-fill hf no-armor", "Twelve insulated conductors and filler. Expose a continuous thin common metallic mesh sleeve for a distinct axial step directly below the black HF jacket."],
  "5257": ["screen inner no-armor", "Eighteen stranded copper cores with PVC insulation, PVC inner sheath, overall copper braid and PVC outer jacket."],
  "4711": ["sip no-screen no-armor", "Two stranded aluminium phases and one insulated stranded aluminium-alloy neutral messenger form one open twisted bundle. The three black XLPE insulations remain individually visible through the right edge. No common jacket."],
  "4565": ["flat no-screen no-armor", "Four individually insulated flexible copper cores parallel in a single row in a flat PVC telephone cord jacket."],
  "4368": ["quads metal wrap tapes bedding", "Nineteen twisted quartets, cord-paper insulation, paper belt, hermetic aluminium sheath, bedding, steel tape armor, and outer protective serving."],
  "4359": ["quads metal wrap no-armor", "Four twisted quartets with cord-polystyrene insulation, binder, hermetic aluminium sheath and PE jacket without armor."],
  "4356": ["quads messenger no-screen no-armor", "A twisted quartet of four PE-insulated copper cores and a separate stranded steel messenger in a distinct lobe under the shared PVC covering."],
  "4322": ["quads pe screen wrap fill no-armor", "Two quartets with skin-foam-skin PE insulation, hydrophobic filling, binder, overall aluminium-polymer screen and PE jacket. Keep the contact wire concealed."],
  "4321": ["quads pe screen wrap inner over tapes", "Two quartets, binder, overall aluminium-polymer screen, PE sheath, bedding, steel tape armor and protective serving."],
  "4316": ["quads pe screen wrap fill no-armor", "One compact helical quartet with four individually insulated cores visibly revolving together as one group, PE insulation, hydrophobic filling, binder, then a distinct continuous silver crosshatched aluminium-polymer screen exposed axially between the binder and the PE jacket."],
  "4210": ["quads pe screen wrap no-armor", "Four solid warm copper cores with a visible shared helical turn of the quartet, PE insulation, PET binder, an overall continuous silver crosshatched screen visible for a distinct axial step, and PE jacket. Keep the contact wire concealed."],
  "4237": ["quads pe screen wrap no-armor", "Twelve compact twisted quartets with discernible grouping at the sheath lip and PE insulation, binder, then a continuous silver crosshatched overall screen exposed axially below the PE jacket."],
  "4218": ["quads metal wrap", "Four twisted quartets of copper conductors, skin-foam PE insulation, binder, separate metallic protective sheath, PE jacket."],
  "4349": ["quads metal wrap tapes bedding", "Four copper quartets, skin-foam PE insulation, binder, aluminium sheath, bedding, steel tape armor and PE jacket."],
  "2451": ["central-messenger no-screen no-armor", "Six flexible copper conductors with PE insulation twisted around a separately identifiable central steel messenger, under a common PVC jacket."],
  "2319": ["screen hf no-armor", "Three large stranded copper phase cores and three smaller PE cores alternating in the gaps, XLPE insulation, a common foil-and-braid shield, and HF jacket."],
  "2078": ["screen inner no-armor", "Thirty-six flexible copper cores, PVC insulation, inner polymer sheath, overall braided screen and PVC outer jacket."],
  "5529": ["thermo no-screen no-armor", "Two solid thermoelectrode cores of different sections, one warm copper and one silver-grey constantan, individually PVC insulated."],
  "5611": ["thermo no-screen no-armor", "Two flexible stranded thermoelectrode cores of different sections, one warm copper and one silver-grey constantan, individually PVC insulated."],
  "5506": ["thermo screen no-jacket no-armor", "Two thermoelectrode cores of different sections, one warm copper and one silver-grey constantan, individual PET film insulation, common textile braid and outer tinned-copper screen."],
  "5507": ["thermo screen no-jacket no-armor", "Two thermoelectrode cores of different sections, one warm copper and one silver-grey constantan, individual film insulation, common textile braid and outer tinned-copper screen."],
  "5508": ["thermo screen no-jacket no-armor", "Two thermoelectrode cores of equal section, one warm copper and one silver-grey constantan, individual film insulation, common textile braid and outer tinned-copper screen."],
  "4569": ["screen fire hf tinned polymer-fill no-armor", "Six tinned copper cores grouped as two twisted triples, individual mica barriers and polymer insulation, filler, a foil screening step and a separate tinned wire braid, then black HF jacket."],
  "6846": ["screen no-armor", "Four solid copper cores with individually coloured insulation. Keep the existing grouping profile. Expose overall foil and separate outer braid as two steps of the screening assembly under the LS jacket."],
  "3562": ["screen no-armor pairs fire hf", "Nine twisted copper pairs, 18 total. Show mica below each individual halogen-free insulation and one clearly exposed overall silver mesh screen beneath the HF jacket. No armour."],
  "3482": ["screen wires inner over pairs fire hf", "Four twisted pairs, eight copper ends, individual mica barriers and halogen-free insulation. Outward from the pairs expose one thin overall screen, then intermediate polymer sheath, then separate round steel wire armour and outer HF jacket."],
  "3448": ["screen no-armor coax-foil", "Single central conductor, foamed dielectric, exposed foil-and-braid screening assembly, black LS-LTx jacket."],
  "3350": ["screen no-armor coax-braid", "Single central conductor, dielectric, one visible metallic screen and black outer jacket."],
  "2144": ["optical", "Exactly 24 fine individually buffered single-mode glass fibres with 0.9 mm tight or semi-tight buffers, grouped within a visible water-blocking aramid yarn reinforcement and black LSZH jacket. Show a separate thin central dielectric strength rod as specified for this illustration. The rod is pale glass-reinforced polymer, flush with the bundle shoulder and visibly distinct from both fibre and metal. No loose tubes, copper or metallic armor."],
  "1994": ["optical", "Exactly four thin colored OS2 glass fibres in one central gel-filled polymer loose tube. Show dielectric strength yarn and water-blocking material surrounding the tube, a separately exposed longitudinal steel tape sleeve with closely spaced transverse corrugation ribs and a straight longitudinal seam, followed directly by black polyethylene outer jacket. No smooth spiral overlaps or second black jacket. No copper cores."],
  "2118": ["single yellow-green", "One flexible stranded copper bundle. Exactly one continuous yellow-green striped insulation layer in direct contact with the copper. Bare bundle goes straight into that layer; no white underlayer, separate jacket, screen or armor."],
  "2264": ["screen wires inner over hf", "Three individually insulated stranded copper cores form a compact twisted assembly. Expose a separate thin overall screen around the assembly, then a short polymer protective bedding, then distinct round steel armor wires, and the black halogen-free outer jacket."],
  "2221": ["screen no-armor pairs wrap hf", "Four solid copper cores in two twisted pairs with individual fire-resistant insulation, short binder wrap, a separate overall foil screen and orange halogen-free outer jacket. No visible drain wire or armor."],
  "2014": ["bitflame fire pairs wrap hf no-screen no-armor", "Four twisted pairs of solid copper conductors in two offset depth groups of two pairs each. Show eight individually countable copper ends, two per pair, all exposed and centered. Each conductor has a short visible mica step and halogen-free insulation. Show common polyester binder tape and a red halogen-free jacket."],
  "2013": ["bitflame fire pairs wrap hf no-screen no-armor", "Twenty twisted pairs of solid copper conductors, each with a short visible mica step and halogen-free insulation. Arrange 4 staggered depth groups of five complete pairs. At the left show exactly 40 separate visible metal tips, ten tips per depth group, each joined to its own insulation. Keep the alpha boundary clean: no isolated flecks, coloured fringes or scattered pixels around the jacket or the conductors. Show common polyester binder tape and a red halogen-free jacket."],
  "2012": ["bitflame fire pairs wrap hf no-screen no-armor", "Ten twisted pairs of solid copper conductors, each with a short visible mica step and halogen-free insulation. Arrange 2 staggered depth groups of five complete pairs. At the left show exactly 20 separate visible metal tips, ten tips per depth group, each joined to its own insulation. Keep the alpha boundary clean: no isolated flecks, coloured fringes or scattered pixels around the jacket or the conductors. Show common polyester binder tape and a red halogen-free jacket."],
  "1886": ["screen fire pairs wrap hf no-armor", "Fourteen twisted pairs in two offset depth groups of seven pairs each. Show 28 individually countable copper ends without overlaps, 14 per group, with a short individual fire barrier step under the insulation. Show matte binder tape, a separate overall metallic screen and black halogen-free outer jacket."],
  "7119": ["screen no-armor coax-braid", "Single central conductor, air-spaced dielectric with a visibly hollow annular space around the centre conductor supported by a fine polyethylene spiral, visible metallic braided screen and black jacket."],
  "3336": ["screen no-armor coax-foil", "Single central conductor, foamed dielectric, aluminium foil and metallic braid as one exposed screening assembly, then PVC jacket."],
  "3335": ["screen no-armor coax-foil", "Single copper centre, polyethylene dielectric with visible internal air space, one exposed concentric foil-and-braid screening assembly and black outer jacket."],
  "7880": ["screen no-armor coax-foil", "Solid copper centre, white foamed polyethylene dielectric, multi-layer foil and tinned copper braid represented by one clearly exposed concentric schematic screen, and yellow PVC jacket."],
  "2941": ["screen tapes inner over pairs", "24 twisted pairs of PVC-insulated copper conductors. From the exposed pairs outward, the first step is the overall silver mesh screen directly around the pairs. The second step is the black intermediate protective sheath. Then expose overlapping steel tape armour and the outer LS jacket. No wire armour."],
  "2940": ["screen tapes inner over pairs", "12 twisted pairs of PVC-insulated copper conductors. From the exposed pairs outward, the first step is the overall silver mesh screen directly around the pairs. The second step is the black intermediate protective sheath. Then expose overlapping steel tape armour and the outer LS jacket. No wire armour."],
  "2443": ["no-screen no-armor pairs utp-patch", "Four distinguishable twisted pairs, eight stranded copper ends, colour-coded individual insulation and a grey outer jacket. No screen, armour, or coaxial dielectric."],
  "2315": ["screen no-armor coax-double", "Single central conductor, dielectric, double metallic braid shown as one screening assembly, with two fine nested braid edges visible at its cut shoulder under black jacket."],
  "7616": ["screen wires inner pairs outside", "14 copper twisted pairs; expose inner protective polymer, round wire armor and a separate overall screen outside the armor under black LS jacket. Keep the 14-pair bundle compact; some conductor ends can be naturally occluded so the protective layers remain legible."],
  "7615": ["screen wires inner outside", "Four stranded copper cores, internal protective sheath, round wire armor and distinct external screen under black LS jacket."],
  "7613": ["screen tapes inner fire outside", "Five copper cores, individual mica and colored insulation; inner protection, overlapping steel tape armor and distinct foil screen outside armor under black LS."],
  "4488": ["pairs no-armor no-screen inner hf", "20 twisted copper pairs, halogen-free insulation, compact bundle, polymer protection and black halogen-free jacket. Remove metal armor."],
  "4487": ["pairs no-armor no-screen inner hf", "12 twisted copper pairs, halogen-free insulation, compact bundle, polymer protection and black halogen-free jacket. Remove metal armor."],
  "4352": ["metal fill wrap pairs no-armor no-screen pe", "Seven solid copper twisted pairs; PE insulation, hydrophobic filling, belt insulation and a smooth aluminium sheath under black PE."],
  "4282": ["metal fill wrap pairs no-armor no-screen pe", "14 copper twisted pairs, PE insulation, hydrophobic filling, belt insulation and a distinct smooth aluminium sheath under PE."],
  "4281": ["metal fill wrap pairs no-armor no-screen pe", "12 copper twisted pairs, PE insulation, hydrophobic filling, belt insulation and a distinct smooth aluminium sheath under PE."],
  "4280": ["metal fill wrap pairs no-armor no-screen pe", "Ten copper twisted pairs, PE insulation, hydrophobic filling, belt insulation and a distinct smooth aluminium sheath under PE."],
  "4277": ["metal fill wrap pairs tapes bedding no-screen pe", "24 copper twisted pairs. Use PE insulation, hydrophobic filling and belt insulation. Show the reinforced smooth aluminium sheath, polymer bedding and steel tapes as separate steps under PE."],
  "4276": ["metal fill wrap pairs tapes bedding no-screen pe", "19 copper twisted pairs. Use PE insulation, hydrophobic filling and belt insulation. Show reinforced smooth aluminium sheath, polymer bedding and steel tapes separately under PE."],
  "4279": ["metal fill wrap pairs tapes bedding no-screen pe", "Seven copper twisted pairs, PE insulation, hydrophobic filling and belt. Expose reinforced smooth aluminium sheath separately from bedding and steel tapes under PE."],
  "4273": ["metal fill wrap pairs tapes bedding no-screen pe", "Three copper twisted pairs, PE insulation, hydrophobic filling and belt. Expose smooth aluminium sheath separately from bedding and steel tapes under PE."],
  "4243": ["metal wrap pairs tapes bedding no-screen pvc-pe", "24 twisted copper pairs, individual PVC and belt insulation. Separate the reinforced aluminium sheath, polymer protection and steel tape armor under PE."],
  "4242": ["metal wrap pairs tapes bedding no-screen pvc-pe", "19 twisted copper pairs, individual PVC and belt insulation. Separate reinforced aluminium sheath, polymer protection and steel tape armor under PE."],
  "4241": ["metal wrap pairs tapes bedding no-screen pvc-pe", "30 twisted copper pairs, individual PVC and belt insulation. Separate smooth aluminium sheath, polymer protection and steel tape armor under PE."],
  "4133": ["screen wires inner over pairs", "Seven copper twisted pairs; overall aluminium screen, polymer protection then round steel wire armor under black LS. Replace broad metal tapes."],
  "4132": ["screen wires inner over pairs", "Exactly five compact twisted pairs with two solid copper conductors per pair. Stagger the five pair ends slightly in depth so that both ends of each pair are individually visible, ten copper tips in total. From the pairs outward: thin silver mesh overall aluminium screen directly around the bundle, then black intermediate protective sheath, then armour of separate round galvanized steel wires, then black outer LS jacket. Starting at the exposed pairs, the FIRST step is silver mesh and the SECOND is black polymer, followed by the round steel wires. No steel tape armour or mica."],
  "4127": ["screen wires inner over pairs fire", "Five copper twisted pairs with individual mica underneath insulation; overall aluminium screen, polymer protection and round wire armor under black LS."],
  "3302": ["screen wires inner over pairs fire", "Three copper twisted pairs with individual mica underneath insulation; overall aluminium screen, polymer protection and round wire armor under black LS."],
  "3872": ["metal lead paper tapes bedding no-screen", "Four aluminium conductors. Replace plastic with matte impregnated paper on each core. Show distinct paper belt, smooth lead sheath, bedding, steel tapes and black protective covering."],
  "3825": ["metal paper tapes bedding screen", "Three aluminium conductors, impregnated individual paper insulation, paper belt, screen inside smooth aluminium sheath, bedding, steel tapes and black PVC jacket."],
  "3700": ["screen wires inner over pairs fire", "Ten copper twisted pairs with individual fire barriers, distinct aluminium screen, intermediate protection, round wire mechanical protection and black LS jacket."],
  "3805": ["screen pairs no-armor pe messenger", "Four twisted pairs with PE insulation and common foil screen under PE. Show the separate parallel support messenger outside the round signal cable, attached by a continuous narrow web."],
  "3707": ["screen no-armor tv", "Copper center, white dielectric, one thin schematic metallic screen representing both foil and shielding braid, which may be shown as a single visual step, then outer jacket."],
  "3646": ["screen wires inner over pairs", "Five twisted copper pairs; show the thin common screen, protective polymer sheath and round wire armor as distinct steps from inside out. Keep the black jacket."],
  "3462": ["optical", "Eight thin coloured glass fibres inside one central polymer loose tube with hydrophobic filling. Show moisture protection, strength members and a black outer polymer jacket. No metallic armour, metallic wrap or copper conductor."],
  "3461": ["optical", "Fine glass fibres in the protective optical module; show strength and water blocking elements and polymer jacket. No copper."],
  "3460": ["optical", "24 thin coloured fibres distributed across optical tubes around a central strength member; moisture barrier, reinforcement and black jacket. No copper."],
  "3458": ["optical", "28 fine glass fibres in optical tubes, strength elements, moisture barrier and polyethylene jacket. Keep the modules and strength elements legible even when some of the 28 fibres are hidden by the compact bundle. No copper or electrical insulation."],
  "3456": ["optical", "Eight fine glass fibres in protected optical module(s) with strength element and protective layers underneath outer jacket. No copper or added steel tape armor."],
  "3447": ["optical", "48 fine coloured glass fibres in optical modules around a central strength element, moisture protection and protective layers beneath polyethylene jacket. No copper."],
  "3442": ["optical", "Eight fine glass fibres in a protective optical module, strength elements and protective layers under polymer jacket. No copper."],
  "3436": ["optical", "Fine glass fibres inside optical tubes, separate strength elements and mechanical armour with intermediate protection and flame-retardant outer jacket. No copper."],
  "3435": ["optical", "Exactly eight glass fibres total across all hydrophobic-filled polymer optical modules stranded around a central strength member. The total across module mouths is eight, with one distinguishable glass tip per fibre. Do not repeat a bundle of eight inside each module or render multiple tips for one fibre. Show inter-module water blocking, binder wrap, an intermediate polyethylene sheath, armour of distinct round galvanized steel wires and a black outer polyethylene jacket. No steel tape armour or copper conductors."],
  "3434": ["optical", "Fine coloured glass fibres inside hydrophobic-filled polymer optical modules arranged around a central strength member. Show inter-module filling, an intermediate polymer sheath, distinct round galvanized steel wire armour and a black flame-retardant polymer jacket. No steel tape armour or copper conductors."],
  "6153": ["optical", "Eight glass fibres inside exactly four hydrophobic-filled polymer optical modules around a central dielectric strength rod. Show inter-module moisture protection and one common wrap of aramid or equivalent strength yarn around the entire core directly below a black polyethylene jacket. No individual strength wraps, intermediate sheath, metal armour or copper conductors."],

  "2152": ["wires inner polymer-fill", "Three solid round copper cores with PVC including yellow-green PE, filler and inner PVC. Replace tapes with round steel wires. Keep black PVC."],
  "2279": ["screen pairs no-armor", "Eight copper cores form four twisted Cat 5 pairs: blue, orange, green and brown, each with its matching white-striped partner. One overall screen and outer jacket. At the jacket opening arrange the four pairs in four quadrants: blue pair upper left, orange pair upper right, green pair lower left, brown pair lower right. Stagger their stripping planes slightly so neighbouring copper end faces do not overlap. Each quadrant shows two unoccluded copper end faces, including both ends of the green pair. Eight separately countable ends."],
  "2268": ["fire tapes inner polymer-fill hf", "Five copper cores with mica and halogen-free insulation, filler, inner protection and distinct steel tape armour under the black jacket. Arrange the five cores on a pentagonal ring with an empty centre. Each of the five insulated cores has exactly one exposed copper tip; no sixth tip, phantom wire or central conductor."],
  "1476": ["fire screen pair-only pairs no-armor hf", "Two twisted pairs, each with its own screen. Four copper cores, mica under individual insulation, black halogen-free jacket. Remove tape armour."],
  "1472": ["fire no-armor no-screen", "Three coloured copper cores, mica beneath each insulation, compact twisted assembly and black jacket. Remove the extraneous metallic armour."],
  "1470": ["screen wires inner", "Ten individually insulated copper cores, inner polymer protection, a distinct overall screen and round wire armour beneath black jacket."],
  "1618": ["screen wires inner over pairs", "Fourteen twisted pairs, overall screen, polymer protection over screen, round wires replacing tapes and black LS jacket."],
  "3644": ["screen wires inner over pairs", "Two twisted pairs, distinct overall metallic screen, protective polymer under the round wire armour, black LS jacket."],
  "1328": ["pairs no-armor no-screen polymer-fill", "Six twisted pairs of twelve coloured copper cores in black LS jacket. Preserve existing polymer filling and remove the spurious metal armour."],
  "1499": ["no-armor no-screen", "Five equal round copper cores with coloured insulation around a free centre inside the compact black LS jacket. Remove extraneous metallic layers."],
  "1355": ["no-armor no-screen hf", "Three copper cores with halogen-free insulation in a compact twisted core and black halogen-free jacket. Remove spurious metallic armour."],
  "7842": ["screen fire wires inner over pairs", "Two twisted pairs, mica under the individual insulation, overall foil screen, intermediate polymer step, round wire armour and black LS jacket."],
  "0709": ["screen fire wires inner over pairs", "Ten twisted pairs of twenty individually insulated copper cores with individual fire barriers. From the exposed twisted pairs outward the steps are: thin silver mesh screen, one matte black intermediate polymer sheath, round steel-wire armour, and outer LS jacket. Place the black intermediate sheath on the outside of the screen and directly beneath the round armour wires. The screen is the metallic step nearest the exposed pairs."],
  "0356": ["screen no-armor xlpe", "One stranded aluminium core, inner semiconducting screen, XLPE, outer semiconducting screen, a distinct metallic screen (copper wires, 50 mm² total, rendered symbolically) and black LS jacket."],
  "0373": ["screen aluminium-wires xlpe polymer-fill wrap", "Three stranded aluminium cores with individual semiconducting layers and XLPE. Expose metallic screen, core filling, separator and round aluminium-wire armour under black polyethylene. Remove broad tape armour."],
  "5625": ["single amber", "One solid round copper winding wire with very thin conformal enamel, almost the same diameter as bare copper. Remove white insulation and black jacket."],
  "5444": ["single yellow tinned", "One stranded tinned copper core and one continuous yellow PVC insulation layer. Remove the second thick yellow sleeve."],
  "5316": ["screen pair-only pairs wires inner", "Ten twisted pairs. Expose each pair's individual metallic screen, intermediate protection, round wire armour and black jacket."],
  "7235": ["screen tinned fibre no-jacket no-armor", "Three tinned stranded copper cores with thin fibrous underlay beneath coloured PVC and an overall metallic screen exposed as the final surface. Remove thick black jacket."],
  "5398": ["screen selected-core no-armor", "Three stranded copper cores: one 0.12 mm² core with a screen only around its own PTFE insulation and two 0.5 mm² cores with PTFE only. Preserve common fluoropolymer jacket. Expose all three conductor ends. The small bare metal tip is about 49 percent of the diameter of either large bare metal tip."],
  "5397": ["screen no-jacket no-armor ptfe", "Two stranded individually PTFE-insulated copper cores, one common exposed metallic screen. Remove thick black jacket."],
  "5396": ["screen no-jacket no-armor ptfe", "One stranded copper core with individual PTFE, exposed metallic screen as the outer surface. Remove the black jacket."],
  "7581": ["screen fire pairs no-armor hf", "Four twisted pairs in four quadrants, with two individually mica-wrapped copper ends per quadrant. Slightly stagger neighbouring pairs axially so all eight tips and mica bands are separately visible. Keep one thin common screen and the black halogen-free jacket. Remove extraneous thick metal tapes."],
  "5383": ["screen wires inner over pairs tinned", "One twisted pair of tinned flexible copper wires, separate common screen and round wire armour with polymer protection between them and black LS jacket."],
  "5382": ["screen pairs tinned", "Twenty-four twisted pairs of 48 insulated copper cores, one overall metallic screen exposed as a step beneath black LS jacket."],
  "5361": ["screen fire wires inner over", "Ten individual copper cores with mica under coloured insulation; separate common screen, inner polymer protection, wire armour and black LS jacket."],
  "4963": ["no-armor no-screen", "Three parallel stranded copper cores in one plane, individually insulated in coloured PVC, closely enclosed in one shared flat white PVC jacket. Remove the round shape and triangular layout."],
  "7677": ["screen pairs no-armor", "One twisted pair, add a thin common foil screen below black LS jacket."],
  "7673": ["screen pair-screen pairs no-armor", "Two twisted pairs with a separate foil screen on each and an additional overall foil screen under black LS jacket."],
  "7662": ["screen fire wires", "37 individually insulated copper cores with mica, compact circular assembly, distinct round wire armour, polymer protection and separate metallic screen under black LS jacket."],
  1772: ['screen tinned wrap', 'Show the common wrap and a distinct thin silver mesh screen beneath the black jacket.'],
  2902: ['fire', 'Expose pale mica tape under the individual insulation on every one of the 27 conductors.'],
  4248: ['tapes inner pairs wrap', 'Expose steel tape armour outside the inner sheath and inside the outer polyethylene jacket.'],
  2303: ['screen pair-screen pairs', 'Expose a separate thin screen on each of four pairs, then a distinct common screen below the jacket.'],
  2107: ['single brown', 'One bare copper strand bundle transitions directly into one continuous brown insulation layer. Remove the white sleeve entirely.'],
  2104: ['single grey', 'One bare copper strand bundle transitions directly into one continuous grey PVC insulation layer. Remove the white sleeve entirely.'],
  1885: ['screen fire pairs', 'Expose the common metallic screen under the halogen-free jacket and the mica beneath individual insulation on twelve pairs.'],
  3311: ['screen fire pairs', 'Expose the common metallic screen under the halogen-free jacket and the mica beneath individual insulation on seven pairs.'],
  7846: ['screen fire wires pairs', 'Show the mica on each conductor and the common thin metallic screen as separate steps from the wire armour.'],
  1506: ['screen no-armor pairs', 'Show the ten pairs, a single overall metallic screen and the outer jacket. Remove the armour-like extra metal layer.'],
  1498: ['screen wires inner pairs', 'Replace broad steel tapes with a single ring of round steel wires. Keep the common screen and a distinct polymer layer between screen and armour.'],
  7679: ['screen pairs', 'Show one common foil-like silver screen around six twisted pairs and below the LS jacket.'],
  '0409': ['braid tinned', 'One tinned copper strand bundle, heat-resistant insulation and a thin textile protective braid as the outermost surface. Remove the thick plastic jacket.'],
  5447: ['single green tinned', 'One tinned copper strand bundle transitions directly into one continuous green PVC layer. Remove the additional green sleeve and its step.'],
  7290: ['screen tinned fibre no-jacket', 'Expose an individual fibrous wrap under each PVC insulation and one common metallic screen as the outer surface. No plastic jacket.'],
  7057: ['screen fire', 'Show thin mica under the individual insulation and an independent silver screen below the halogen-free jacket.'],
  4249: ['tapes inner pairs wrap', 'Expose steel tape armour outside the inner sheath and inside the outer polyethylene jacket.'],
  4351: ['metal fill wrap pairs', 'Show a smooth continuous aluminium sheath below the outer polyethylene jacket, over the wrapped filled core.'],
  7017: ['wires fire pairs', 'Replace overlapping steel tapes with a ring of individual round steel armour wires. Preserve mica below each insulation.'],
  3449: ['optical', 'Show 24 fine glass fibres emerging from the optical module. Show separate strength and protection elements and the outer jacket. No copper conductor or electrical core.'],
  3749: ['optical', 'Show 16 fine glass fibres emerging from the optical module. Show separate strength and protection elements and the outer halogen-free jacket. No copper conductor or electrical core.'],
  3230: ['screen pairs', 'Show a distinct common foil-like silver screen around the twisted pair underneath the polyethylene jacket.'],
  2938: ['screen tapes bedding pairs', 'Replace round armour wires with overlapping steel tapes. Show a separate thin screen around seven pairs and a protective bedding under the steel tapes.'],
};

export function cableCorrectionConstruction(profile, sku) {
  const id = sku.slice(-4);
  if (id === '1868') return {
    profile,
    heatingAssembly: {kind: 'series-resistive', heatingElements: 1, geometry: 'round',
      element: 'seven-strand CuNi2', insulation: 'PFA', screen: 'Cu-Ni-plated metal braid', outerSheath: 'PFA'},
    anatomy: 'Show one slender seven-strand CuNi2 resistance conductor, individual PFA insulation, a separate finely woven Cu-Ni-plated braid and one PFA outer sheath. Expose each step clearly.',
  };
  if (id === '7853') return {
    profile,
    heatingAssembly: {kind: 'series-resistive', heatingElements: 2, geometry: 'round',
      insulation: 'individual TPE', screen: 'overall aluminium-polyester foil', outerSheath: 'grey TPE'},
    anatomy: 'Show the active SHTL-LT heater only: two distinct stranded alloy heating conductors with individual TPE insulation, a thin common screen step, and a grey TPE sheath. Keep the internal drain conductor concealed. No connector, cold lead, or self-regulating matrix.',
  };
  const heatingVariants = {
    7856: ['polymer', 'metal braid', 'black polymer'],
    7254: [null, null, 'black insulating polymer'],
    1867: [null, null, 'orange insulating polymer'],
    1862: ['heat-resistant polymer', 'tinned copper braid', 'red fluoropolymer'],
    1861: ['heat-resistant polymer', 'tinned copper braid', 'blue fluoropolymer'],
    1856: ['polymer', 'overall metallic screen', 'thermoplastic elastomer'],
    7854: ['heat-resistant polymer', 'metal braid', 'thermoplastic'],
  };
  const heating = heatingVariants[id];
  if (heating) {
    const [insulation, screen, outerSheath] = heating;
    return {
      profile,
      heatingAssembly: {kind: 'self-regulating', busConductors: 2, geometry: 'flat',
        matrix: 'continuous dark semiconductive polymer', insulation, screen, outerSheath},
      anatomy: 'Two slender parallel copper bus conductors side by side and embedded in one continuous dark flat semiconductive heating matrix. ' +
        (screen ? 'Expose the shared ' + insulation + ' electrical insulation, then the thin distinct ' + screen +
          ', then the ' + outerSheath + ' outer jacket. ' :
          'The ' + outerSheath + ' jacket directly covers the shared matrix. No separate insulation step, metallic screen, or braid. ') +
        'Keep a flattened cross-section throughout. No armour, third conductor, terminal, or cold lead.',
    };
  }
  if (['7864', '7863'].includes(id)) {
    return {
      profile,
      heatingAssembly: {kind: 'series-resistive', heatingElements: 1, geometry: 'round',
        element: 'stranded nichrome', insulation: 'glass yarn braid and silicone rubber',
        screen: 'external tinned copper protective braid'},
      anatomy: 'Show the active heating section only. A slender silver-grey stranded nichrome heating element is covered by white woven glass yarn, then a distinct reddish-brown silicone rubber step, then the continuous outer protective braid. The braid is the outermost layer. Do not add a jacket over it, a copper power core, a cold lead, or a terminal.',
    };
  }
  if (['7857', '7858', '7859', '7860', '7861', '7862'].includes(id)) {
    return {
      profile,
      heatingAssembly: {kind: 'series-resistive', heatingElements: 1, geometry: 'round',
        insulation: 'fluoropolymer', screen: 'nickel-plated copper braid', outerSheath: 'fluoropolymer'},
      anatomy: 'Show one slender resistance heating element, fluoropolymer insulation directly around it, a separate fine silver nickel-plated copper braid, and one smooth black fluoropolymer outer jacket. Use the same construction for the different resistance ratings. No heavy power conductor, second core or armor.',
    };
  }
  if (id === '7872' || id === '7871') {
    return {
      profile,
      heatingAssembly: {kind: 'self-regulating', busConductors: 2, geometry: 'flat',
        matrix: 'conductive polymer', screen: 'aluminium foil and protective braid', outerSheath: 'blue TPE'},
      anatomy: 'Cutaway of the flat blue heating segment only. Two parallel copper bus conductors embedded side by side in one dark self-regulating conductive-polymer matrix. Expose electrical insulation, then the thin aluminium foil and protective braid as one screening assembly, then the blue TPE outer sheath. No mains plug, cold lead or armour in the cutaway.',
    };
  }
  if (id === '7869') {
    return {
      profile,
      heatingAssembly: {kind: 'series-resistive', heatingElements: 1, geometry: 'round',
        insulation: 'XLPE', screen: 'copper braid', outerSheath: 'PVC'},
      anatomy: 'One slender resistive heating element, heat-resistant XLPE electrical insulation, one clearly exposed copper-braid screening assembly, and outer PVC sheath. Show the slender heating element in the cutaway without substituting a thick copper power conductor.',
    };
  }

  const single = {6819: 'grey', 6820: 'orange', 5237: 'violet', 5236: 'light blue', 5234: 'green'}[id];
  const pair = {4364: 'violet', 4363: 'blue', 4362: 'yellow'}[id];
  const coax = {
    3715: ['polyethylene', 'black', 'white polyethylene dielectric'],
    3716: ['polyethylene', 'black', 'dielectric'],
    3712: ['PVC', 'black', 'dielectric'],
    3719: ['PVC', 'black', 'foamed dielectric'],
    7107: ['polyethylene', 'black', 'porous dielectric'],
    3714: ['PVC', 'white', 'porous polyethylene dielectric'],
  }[id];
  const construction = { ...profile.technicalConstruction };
  const requested = { ...profile, technicalConstruction: construction };
  delete requested.outerSheathGeometry;
  delete requested.schematicAssumptions;
  let anatomy;
  const correction = reviewedCorrections[id];
  if (correction) {
    const [features, instruction] = correction;
    if (['2279', '5398', '4963'].includes(id)) requested.conductorShape = 'circular';
    const flags = new Set(features.split(' '));
    anatomy = instruction;
    if (flags.has('utp-patch')) {
      Object.assign(requested, {cores: 8, geometry: 'round', conductorConstruction: 'stranded',
        conductorMaterial: 'copper', hasOuterJacket: true, outerJacket: 'grey',
        coreColors: ['white-blue', 'blue', 'white-orange', 'orange', 'white-green', 'green', 'white-brown', 'brown']});
      delete requested.coreLayout;
      delete requested.coaxial;
      delete construction.coaxial;
    }

    if (flags.has('screen')) {
      const screenType = ['0356', '0287'].includes(id) ? 'copper-wires'
        : ['1772', '7290', '7235', '5397', '5396', '5385', '5381', '2078', '5506', '5507', '5508'].includes(id) ? 'braid' : 'foil';
      Object.assign(requested, {shield: true, shieldType: screenType});
      Object.assign(construction, {screen: true, screenType,
        screenPlacement: flags.has('pair-screen') ? 'overall-and-each-pair'
          : flags.has('pair-only') ? 'each-pair' : flags.has('selected-core') ? 'selected-core' : 'under-outer-jacket'});
    }
    if (['coax-foil', 'coax-braid', 'coax-double'].some(flag => flags.has(flag))) {
      Object.assign(requested, {cores: 1, geometry: 'round', hasOuterJacket: true, coaxial: true});
      delete requested.pairedGroupSize;
      Object.assign(construction, {screenType: flags.has('coax-foil') ? 'foil-and-braid' : 'braid'});
      if (['3448', '3336', '7880'].includes(id)) construction.insulationMaterial = 'foamed polyethylene dielectric';
      if (['7119', '3335'].includes(id)) construction.insulationMaterial = 'air-spaced polyethylene dielectric';
      if (id === '2315') construction.insulationMaterial = 'polyethylene dielectric';
      if (id === '7880') {
        Object.assign(requested, {outerJacket: 'yellow', conductorMaterial: 'copper', conductorConstruction: 'solid'});
        construction.outerMaterial = 'PVC';
      }
    }
    if (flags.has('no-screen')) {
      Object.assign(requested, {shield: false, shieldType: null});
      Object.assign(construction, {screen: false, screenType: null, screenPlacement: null});
    }
    if (flags.has('wires') || flags.has('aluminium-wires') || flags.has('tapes') || flags.has('no-armor')) {
      const armorType = flags.has('wires') ? 'steel-wires' : flags.has('aluminium-wires') ? 'aluminium-wires' : flags.has('tapes') ? 'steel-tapes' : null;
      Object.assign(requested, {armor: Boolean(armorType), armorType});
      Object.assign(construction, {armor: Boolean(armorType), armorType});
    }
    if (flags.has('fire')) {
      requested.specialElements = [...new Set([...(requested.specialElements ?? []), 'fire-barrier'])];
      Object.assign(construction, {fireBarrier: true, fireBarrierStatus: 'present', fireBarrierMaterial: 'mica-containing-tapes',
        fireBarrierPlacement: 'around-each-conductor-under-individual-insulation'});
    }
    if (flags.has('core-screen')) Object.assign(construction, {screenPlacement: 'each-core', metallicCoreScreens: true});
    if (flags.has('quads')) requested.pairedGroupSize = 4;
    if (flags.has('aluminium')) requested.conductorMaterial = 'aluminium';
    if (flags.has('flat')) {
      Object.assign(requested, {geometry: 'flat', hasOuterJacket: true});
      Object.assign(construction, {reviewedFlatLayout: true, outerMaterial: 'PVC', insulationMaterial: 'PVC'});
    }
    if (flags.has('sip')) {
      Object.assign(requested, {geometry: 'twisted-bundle', productType: 'sip', cores: 3, hasOuterJacket: false, outerJacket: null,
        conductorMaterial: 'aluminium', conductorConstruction: 'stranded', coreColors: Array(3).fill('black')});
      construction.insulationMaterial = 'black light-stabilised XLPE';
      construction.outerMaterial = null;
    }
    if (['1695', '1718'].includes(id) && requested.cores !== 8) {
      requested.cores = 8;
      requested.coreColors = ['white', 'blue', 'white', 'orange', 'white', 'green', 'white', 'brown'];
      delete requested.coreLayout;
    }
    if (id === '4565') {
      Object.assign(requested, {cores: 4, coreColors: ['red', 'green', 'yellow', 'black'], conductorMaterial: 'copper', conductorConstruction: 'stranded'});
      delete requested.coreLayout;
    }
    if (flags.has('thermo')) {
      requested.conductorMaterial = 'copper';
      construction.coreMaterials = ['copper', 'constantan'];
      construction.conductorDetail = 'exactly one warm copper tip and one silver-grey constantan tip, keeping their separate nominal sections';
      if (flags.has('screen')) {
        construction.insulationMaterial = 'PET film';
        construction.innerSheath = id === '5506' ? 'common textile braid' : 'common matte ivory textile braid with visible tightly woven yarn, exposed as its own step beneath the outer metallic screen';
      } else construction.insulationMaterial = 'PVC';
      if (id === '5529') requested.conductorConstruction = 'solid';
      if (id === '5611') requested.conductorConstruction = 'stranded';
    }
    if (['6846', '4569'].includes(id)) {
      requested.shieldType = 'foil-and-braid';
      construction.screenType = 'foil-and-braid';
      construction.screenSubLayers = ['inner overall foil', 'outer woven metallic braid'];
    }
    if (id === '4569') requested.pairedGroupSize = 3;
    if (flags.has('central-messenger')) construction.centralStrengthMember = 'stranded steel support messenger';
    if (['4210', '4218', '4349'].includes(id)) requested.conductorMaterial = 'copper';
    if (id === '0287') construction.separator = 'waterblocking tape';
    if (['0676', '6783', '7600', '4321', '1329'].includes(id)) construction.screenPlacement = 'over-insulated-cores';
    if (flags.has('pairs')) requested.pairedGroupSize = 2;
    if (flags.has('bitflame')) {
      requested.outerJacket = 'red';
    }
    if (id === '2264') construction.screenPlacement = 'over-insulated-cores';
    if (['2940', '2941'].includes(id)) {
      construction.screenPlacement = 'over-insulated-cores';
      construction.insulationMaterial = 'PVC';
    }
    if (id === '4132') {
      Object.assign(requested, {cores: 10, conductorMaterial: 'copper', conductorConstruction: 'solid'});
      requested.specialElements = requested.specialElements?.filter(element => element !== 'fire-barrier') ?? [];
      Object.assign(construction, {
        screenPlacement: 'over-insulated-cores',
        fireBarrier: false, fireBarrierStatus: 'absent', fireBarrierMaterial: null, fireBarrierPlacement: null,
      });
    }
    if (flags.has('inner')) {
      construction.innerSheath = 'polymer';
      if (id === '1498' || flags.has('over')) construction.innerSheathOverScreen = true;
    }
    if (id === '1333') {
      construction.innerSheath = 'halogen-free polymer';
      if (requested.armorType === 'schematic-armor' && profile.schematicAssumptions?.['Тип брони'])
        requested.schematicAssumptions = { 'Тип брони': profile.schematicAssumptions['Тип брони'] };
    }
    if (flags.has('bedding')) construction.armorBedding = 'polymer protective bedding over the screen';
    if (flags.has('wrap')) construction.separator = flags.has('bitflame') ? 'polyester binder tape' : 'core wrapping tape';
    if (flags.has('metal')) construction.metalSheath = flags.has('lead') ? 'lead' : 'aluminium';
    if (flags.has('bedding') && flags.has('metal')) construction.armorBedding = 'protective polymer bedding over the metal sheath';
    if (flags.has('pe') || flags.has('pvc-pe')) {
      construction.insulationMaterial = flags.has('pe') ? 'polyethylene' : 'PVC';
      construction.outerMaterial = 'polyethylene';
    }
    if (flags.has('paper')) {
      requested.conductorMaterial = 'aluminium';
      requested.coreColors = Array(requested.cores).fill('matte tan');
      construction.insulationMaterial = 'impregnated paper';
      construction.paperBelt = true;
      if (construction.screen) construction.screenPlacement = 'inside-metal-sheath';
    }
    if (flags.has('outside')) {
      construction.screenPlacement = 'over-armor';
      construction.innerSheathOverScreen = false;
    }
    if (flags.has('messenger')) construction.supportMessenger = 'external parallel support member in a connected secondary lobe';
    if (flags.has('tv')) {
      requested.coreColors = ['white'];
      requested.conductorMaterial = 'copper';
      requested.conductorConstruction = 'solid';
      construction.insulationMaterial = 'white foamed polyethylene dielectric';
      construction.screenType = 'foil-and-braid';
    }
    if (id === '3836') requested.conductorShape = 'sector';
    if (id === '0962') Object.assign(construction, {source: 'owner-approved-artwork-spec', insulationMaterial: 'PVC', outerMaterial: 'black LS PVC'});
    if (id === '7026') {
      requested.conductorMaterial = 'copper';
      requested.shieldType = construction.screenType = 'copper-wires';
    }
    if (['7866', '2298'].includes(id)) construction.insulationMaterial = 'polyethylene';
    if (id === '8078') {
      Object.assign(requested, {hasOuterJacket: false, outerJacket: null, conductorConstruction: 'stranded'});
      Object.assign(construction, {bareConductor: true, insulationMaterial: null, outerMaterial: null});
    }
    if (['4740', '4731'].includes(id)) {
      Object.assign(requested, {geometry: 'twisted-bundle', productType: 'sip', hasOuterJacket: false,
        outerJacket: null, conductorConstruction: 'stranded', coreColors: Array(4).fill('black')});
      Object.assign(construction, {insulationMaterial: 'black light-stabilised XLPE', outerMaterial: null});
    }
    if (flags.has('fill')) construction.interstitialFilling = {status: 'present', material: 'hydrophobic filling', placement: 'between insulated pairs'};
    if (flags.has('polymer-fill')) construction.interstitialFilling = {status: 'present', material: 'polymer filler', placement: 'between insulated cores'};
    if (flags.has('tinned')) Object.assign(requested, {conductorConstruction: 'stranded', conductorFinish: 'tinned'});
    if (flags.has('fibre')) construction.insulationUnderlay = 'thin ivory fibrous winding beneath each core insulation';
    if (flags.has('single')) {
      Object.assign(requested, {conductorConstruction: ['5448', '5418', '5416'].includes(id) ? profile.conductorConstruction : 'stranded',
        coreColors: [features.split(' ')[1]], markingColors: [],
        hasOuterJacket: false, outerJacket: null, shield: false, shieldType: null, armor: false, armorType: null});
      Object.assign(construction, {outerMaterial: null, insulationUnderlay: null, insulationMaterial: 'PVC',
        screen: false, screenType: null, armor: false, armorType: null});
    }
    if (flags.has('no-jacket')) {
      Object.assign(requested, {hasOuterJacket: false, outerJacket: null});
      Object.assign(construction, {outerMaterial: null, screenPlacement: 'over-insulated-cores'});
    }
    if (flags.has('braid')) {
      Object.assign(requested, {hasOuterJacket: true, outerJacket: 'natural glass fibre'});
      Object.assign(construction, {outerMaterial: 'woven heat-resistant textile braid',
        insulationMaterial: 'heat-resistant insulation'});
    }
    if (flags.has('hf')) Object.assign(construction, {insulationMaterial: 'halogen-free polymer', outerMaterial: 'halogen-free polymer'});
    if (flags.has('ptfe') || flags.has('selected-core')) {
      requested.conductorConstruction = 'stranded';
      construction.insulationMaterial = 'PTFE';
    }
    if (flags.has('xlpe')) {
      Object.assign(construction, {insulationMaterial: 'XLPE', semiconductingScreens: true});
      Object.assign(requested, {conductorMaterial: 'aluminium', conductorConstruction: 'stranded'});
    }
    if (id === '0373') construction.outerMaterial = 'polyethylene';
    if (id === '7662') {
      construction.screenPlacement = 'over-armor';
      construction.separator = 'separate polymer protection between the external screen and the round wire armor';
    }
    if (id === '2152') {
      Object.assign(requested, {conductorConstruction: 'solid', coreColors: ['brown', 'blue', 'yellow-green']});
      Object.assign(construction, {insulationMaterial: 'PVC', innerSheath: 'PVC', outerMaterial: 'PVC'});
    }
    if (id === '1499') requested.coreColors = ['white', 'blue', 'black', 'green', 'red'];
    if (id === '2279') {
      Object.assign(requested, {cores: 8, geometry: 'round', hasOuterJacket: true, outerJacket: 'black',
        conductorMaterial: 'copper', coreColors: ['white-blue', 'blue', 'white-orange', 'orange',
          'white-green', 'green', 'white-brown', 'brown']});
      delete requested.coreLayout;
    }
    if (id === '5625') {
      Object.assign(requested, {conductorConstruction: 'solid', conductorMaterial: 'copper', geometry: 'round'});
      construction.insulationMaterial = 'Эмаль';
    }
    if (id === '5398') {
      Object.assign(requested, {cores: 3, geometry: 'round', conductorConstruction: 'stranded',
        hasOuterJacket: true, coreColors: ['white', 'white', 'white'],
        coreLayout: {sectionGroups: [{count: 1, section: 0.12}, {count: 2, section: 0.5}]}});
      construction.outerMaterial = 'fluoropolymer';
      construction.selectedScreenPlacement = 'around the smaller 0.12 mm² insulated conductor only';
    }
    if (id === '4963') {
      Object.assign(requested, {geometry: 'flat', conductorConstruction: 'stranded', hasOuterJacket: true, outerJacket: 'white'});
      Object.assign(construction, {reviewedFlatLayout: true, outerMaterial: 'PVC', insulationMaterial: 'PVC'});
      delete requested.coreLayout;
    }
    if (['7437', '7236', '2824', '7408'].includes(id)) {
      Object.assign(construction, {
        source: construction.source ?? 'owner-approved-artwork-spec',
        fireBarrier: id === '2824',
        insulationMaterial: id === '2824' ? 'PVC' : construction.insulationMaterial ?? 'polymer',
      });
      requested.conductorMaterial = 'copper';
      if (['7437', '2824'].includes(id)) requested.coreColors = Array(requested.cores).fill('black');
      if (id === '7236') {
        Object.assign(requested, {hasOuterJacket: false, outerJacket: null, shieldType: 'braid'});
        Object.assign(construction, {screenType: 'braid', screenPlacement: 'over-individual-insulation', outerMaterial: null});
      } else {
        Object.assign(requested, {hasOuterJacket: true, outerJacket: 'black'});
        construction.outerMaterial = 'black LS PVC';
      }
    }
    const layered = requested.shield || requested.armor || construction.fireBarrier || construction.metalSheath || flags.has('braid');
    requested.visualizationType = layered ? (requested.cores > 1 ? 'MULTICORE + LAYERED' : 'LAYERED')
      : requested.cores > 1 ? 'MULTICORE' : 'SIMPLE';
    if (flags.has('optical')) {
      // Retain the catalog's style selector; the optical prompt specifies the actual fibre assembly.
      const fibreCount = {
        2144: 24, 1994: 4, 3462: 8, 3460: 24, 3458: 28, 3456: 8, 3447: 48,
        3442: 8, 3435: 8, 6153: 8, 3449: 24, 3749: 16,
      }[id];
      const opticalAssembly = {fibreCount, conductiveCoreCount: 0};
      if (id === '3462') Object.assign(opticalAssembly, {moduleCount: 1, modulePlacement: 'central', armour: 'none'});
      if (id === '2144') Object.assign(opticalAssembly, {buffering: 'individual tight or semi-tight', strengthWrap: 'water-blocking aramid yarn', centralStrengthMember: 'dielectric rod', outerJacket: 'black LSZH'});
      if (id === '1994') Object.assign(opticalAssembly, {moduleCount: 1, modulePlacement: 'central', waterBlocking: 'gel and swellable yarn', armour: 'corrugated-steel-tape', outerJacket: 'black PE'});
      if (['3435', '3434'].includes(id))
        Object.assign(opticalAssembly, {modulePlacement: 'around-central-strength-member', armour: 'round-galvanized-steel-wires'});
      if (id === '6153') Object.assign(opticalAssembly, {
        moduleCount: 4, modulePlacement: 'around-central-strength-member', armour: 'none', strengthWrap: 'common',
      });
      return {profile, anatomy, optical: true, opticalAssembly};
    }
  } else if (single || pair || id === '4689') {
    Object.assign(requested, {hasOuterJacket: false, outerJacket: null});
    Object.assign(construction, {outerMaterial: null, insulationUnderlay: null,
      insulationMaterial: single ? (['6819', '6820'].includes(id) ? 'halogen-free polymer' : 'polyethylene') : 'PVC'});
    if (single) {
      Object.assign(requested, {coreColors: [single], markingColors: [], visualizationType: 'SIMPLE'});
      if (id === '6819') anatomy = 'A bare copper strand bundle emerges directly from one continuous grey insulation cylinder. Exactly one stripping shoulder; no inner sleeve or second step.';
    } else if (pair) {
      requested.coreColors = ['white', pair];
      anatomy = 'The two insulated wires form one visibly twisted pair with open space between them. Each wire has one continuous PVC layer. No jacket or wrap around the pair.';
    } else {
      anatomy = 'Two parallel insulated aluminium wires side by side, joined only by a thin flat PVC web bridging their individual insulation along the length. Keep both lobes and the joining web visible to the right edge.';
    }
  } else if (coax) {
    const [material, colour, dielectric] = coax;
    Object.assign(requested, {cores: 3, coreColors: ['white', 'blue', 'white'],
      outerJacket: colour, visualizationType: 'MULTICORE'});
    construction.outerMaterial = material;
    if (id === '3715') {
      Object.assign(requested, {shield: false, shieldType: null, armor: false, armorType: null});
      Object.assign(construction, {screen: false, screenType: null, screenPlacement: null, armor: false, armorType: null});
      delete requested.pairedGroupSize;
      delete requested.coreLayout;
    }
    anatomy = `Inside one common ${colour} ${material} jacket: two separately insulated power wires and one thicker coaxial subassembly. The third copper end is the centre conductor of that subassembly. Its concentric stack is ${dielectric}, one thin silver crosshatched metallic screen, then its own polymer jacket. Expose those three nested layers on the coax only. No overall screen. No armour.`;
  } else if (id === '5294') {
    Object.assign(requested, {conductorConstruction: 'stranded', conductorFinish: 'tinned'});
    Object.assign(construction, {insulationMaterial: 'PVC', insulationUnderlay: 'visible matte ivory fibrous yarn winding on each conductor'});
    anatomy = 'Expose a distinct short matte ivory fibrous yarn band between each silver stranded tip and its coloured PVC. Show both bands fully with visible textile fibres. Keep the common black jacket.';
  } else if (id === '3457') {
    anatomy = 'Armored fibre-optic cable. Expose a single central polymer loose tube with very thin glass optical fibres emerging from hydrophobic gel. Around the tube show round galvanized steel wire armor and then one common black polyethylene jacket. No electrical conductors, no copper, no power wires. Separate each layer with visible axial steps.';
  } else if (id === '0687') {
    construction.innerSheath = 'polymer';
    anatomy = 'Expose the continuous inner polymer sheath as a distinct dark matte sleeve between the five insulated cores and the braided steel armor. The armor is woven in crossing directions. Keep the black outer jacket.';
  } else if (id === '0967') {
    Object.assign(requested, {hasOuterJacket: false, outerJacket: null, armor: true, armorType: 'steel-tapes'});
    Object.assign(construction, {outerMaterial: null, armor: true, armorType: 'steel-tapes',
      insulationMaterial: 'polyethylene', insulationUnderlay: 'inner polyethylene insulation',
      armorBedding: 'protective cushion beneath steel tape'});
    anatomy = 'Show two clearly distinct, concentric polyethylene insulation steps on each of three copper conductors. Gather them in a round core. Expose a protective cushion and galvanized steel tape armor. Steel tape is the external surface continuing to the right edge, with no black jacket over it.';
  } else if (id === '3561') {
    Object.assign(requested, {shield: true, shieldType: 'foil', pairedGroupSize: 2});
    Object.assign(construction, {screen: true, screenType: 'foil', screenPlacement: 'under-outer-jacket',
      insulationMaterial: 'halogen-free polymer', outerMaterial: 'halogen-free polymer'});
    anatomy = 'Show exactly five twisted pairs. Each of the ten copper conductors has a short pale mica step under its individual insulation. Expose one common silver crosshatched metallic screen around all five pairs immediately beneath the black outer jacket.';
  } else if (id === '5618') {
    Object.assign(requested, {shield: true, shieldType: 'foil', visualizationType: 'MULTICORE + LAYERED'});
    Object.assign(construction, {screen: true, screenType: 'foil', screenPlacement: 'under-outer-jacket',
      interstitialFilling: {status: 'present', material: 'polymer', placement: 'between-insulated-cores'}});
    anatomy = 'Expose a short, clearly visible pale matte polymer filler step inside the silver screen. The filler occupies the gaps around and between the two individually insulated thermocouple wires, visibly touching both. Preserve the common silver screen and black jacket. Use muted metallic alloy tips.';
  } else if (id === '4718') {
    Object.assign(requested, {hasOuterJacket: false, outerJacket: null, conductorMaterial: 'aluminium', conductorConstruction: 'stranded', coreColors: ['black', 'black', 'black', 'black']});
    construction.outerMaterial = null;
    anatomy = 'Four equal-section stranded silver aluminium conductors, each individually insulated in black. They form an open helical bundle through the right edge; all four individual contours remain visible. No common sleeve, lip, shield or armor.';
  } else if (id === '1823' || id === '7851') {
    requested.conductorConstruction = 'stranded';
    requested.conductorFinish = 'tinned';
    construction.screenPlacement = 'overall-and-each-pair';
    anatomy = id === '1823'
      ? 'Expose six distinct twisted pairs. Each pair has its own thin silver crosshatched wrap. Show a short pale mica tape step on each of the twelve conductors directly under the colored PVC.'
      : 'Expose seven distinct twisted pairs with a separate thin silver crosshatched wrap around each pair. Keep the common protective steps, including polymer bedding and round steel wire armor.';
  } else if (id === '5470' || id === '5392') {
    Object.assign(requested, {hasOuterJacket: false, outerJacket: null, conductorConstruction: 'stranded', coreColors: [id === '5392' ? 'white' : 'copper']});
    Object.assign(construction, {outerMaterial: null, insulationMaterial: id === '5392' ? 'thin white PTFE tape winding' : null});
    if (id === '5470') Object.assign(construction, {bareConductor: true, conductorDetail: 'warm copper strands twisted into one flexible bare bundle'});
    else anatomy = 'One very thin pale PTFE tape winding directly on the copper strand bundle. Subtle helical seam and one thin stripping step only.';
  } else if (id === '3826') {
    Object.assign(construction, {paperBelt: true, armorBedding: 'protective plastic tapes'});
    anatomy = 'Show distinct matte pale tan impregnated paper around each aluminium core, then one separate common paper belt around all four under the smooth aluminium sheath. Preserve bedding, two steel tapes and the outer protective serving.';
  } else {
    return null;
  }
  return {profile: requested, anatomy, coaxialSubassembly: Boolean(coax), optical: id === '3457'};
}
