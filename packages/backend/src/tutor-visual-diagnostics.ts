// Board repair instructions may name objects from the generated drawing.
// Classify them locally and only return constants, even for an unknown rule.
const boardRejections = [
  ["BOARD_GROUNDING", ["Keep stated numbers, signs and units"]],
  ["BOARD_SOURCE", ["Only use the supplied course figure", "Use the supplied original figure"]],
  ["BOARD_POLICY", ["Omit treatment and care recommendations"]],
  ["BOARD_COORDINATE_REFERENCE", ["Use an existing object coordinate", "That coordinate does not exist"]],
  ["BOARD_COORDINATE_CYCLE", ["Remove a circular coordinate dependency"]],
  ["BOARD_COORDINATE_COUNT", ["Use the required coordinate count"]],
  ["BOARD_BOUNDS", ["Use coordinates on the 600 by 400 page", "Keep the full circle on the page"]],
  ["BOARD_ANGLE", ["The angle and rays must agree", "Use two distinct, non-collinear rays"]],
  ["BOARD_GEOMETRY", ["Use positive length and a signed angle", "Specify top-left and bottom-right corners",
    "Use distinct endpoints", "Give marks distinct endpoints"]],
  ["BOARD_LABEL_FIT", ["Shorten the label or give its cell more space"]],
  ["BOARD_LABEL_COLLISION", ["Space out the labels around"]],
  ["BOARD_LABEL_POSITION", ["Give a pair of label coordinates", "Place label on the page", "Keep labels away from the edge"]],
  ["BOARD_TEXT", ["Supply the text to write", "Use a title and a plain description", "Use short, plain, single-line labels",
    "Use only plain labels"]],
  ["BOARD_TABLE", ["Use grid for a table", "Create tables with grid", "Label each column", "Address an existing grid cell",
    "Use one full-page grid", "Supply a table with", "Give each column a distinct heading", "For a reaction table",
    "Use rows=[]", "Add one value per existing column", "Use one value per column"]],
  ["BOARD_POINTER", ["Point only at visible objects", "Point to an existing step", "Point only at a visible item", "Use pointer=null"]],
  ["BOARD_EDIT", ["Create the first page before editing", "Use a group identifier", "Use an existing object or group ID",
    "Edit the supplied objects", "For addStep provide", "That step is already on the board", "Use values=[]"]],
  ["BOARD_CONTENT", ["The page needs visible content", "Provide a visible action", "Supply one usable visual",
    "A verbal task needs a visual", "Invalid notebook revision", "Draw 1–32 marks", "Draw a sketch with marks",
    "Supply 1–10 selectable items", "Use items=[]"]],
  ["BOARD_SIZE", ["Simplify this page", "Use at most 80 objects", "Use a smaller composition", "Use a smaller visual"]],
  ["BOARD_GRAPH", ["A construction needs an editable graph", "Supply increasing graph bounds", "Supply 1–10 distinctly labeled graph points",
    "Place every graph point", "Use points=[]", "A checked line needs", "A point cannot reach the requested line",
    "Use bounded coefficients", "Zoom in to at most", "Choose a visible point", "The tangent is outside the graph",
    "Choose a visible domain", "Use short plain graph labels", "Specify one motion per point", "Rescale the axes",
    "Use increasing axes and visible graph data", "Use a point and one anchor", "Bind one scale to an existing polynomial",
    "Include the horizontal axis when shading"]],
  ["BOARD_LINKS", ["Supply 2–6 uniquely named ideas", "Use at most 12 distinct edges", "Each edge must connect"]],
  ["BOARD_ACTIVITY", ["Supply ui on the activity", "Use ui=null", "Use only the requested workspace controls",
    "Use distinct short labels", "Use distinct field labels", "Activity controls use taps", "That point is fixed",
    "Give each field a distinct label", "Use distinct model group labels", "Use at most one figure interaction",
    "For select, provide at least two", "Use distinct choices", "Each distinct excerpt must appear",
    "Make each range exactly divisible"]],
  ["BOARD_OVERVIEW", ["Include exactly one row for each", "Give a specific case and an observable result", "Give each idea a distinct name"]],
  ["BOARD_STEPS", ["Use plain reference lines", "Use distinct short steps"]],
  ["WRONG_TARGET", ["Identify the specific targets helped"]],
] as const;

export function boardRejectionReason(message: string) {
  // These instructions include an object ID or a field-specific limit.
  if (message.startsWith("Keep ") && message.endsWith(" on the 600×400 sheet.")) return "BOARD_BOUNDS";
  if (/^Use [01]–\d+ characters for each /u.test(message)) return "BOARD_TEXT";
  for (const [code, prefixes] of boardRejections) {
    if (prefixes.some(prefix => message.startsWith(prefix))) return code;
  }
  return "INVALID_BOARD";
}
