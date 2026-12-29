export const put = (id, kind, xy, label, ink = "primary") => ({
  action: "put", object: { id, kind, xy, ink, label, fill: false, group: "", at: [] },
});
export const valid = {
  mode: "create", title: "Two carts", help: "givens", description: "Cart A and cart B on a straight track.",
  operations: [put("track", "line", [50, 222, 550, 222], ""),
    put("a", "box", [92, 152, 187, 217], "A", "blue"),
    put("b", "box", [413, 152, 508, 217], "B", "teal"),
    put("right", "arrow", [140, 113, 241, 113], "", "blue"),
    put("left", "arrow", [460, 113, 359, 113], "", "teal")],
};
export const invalid = { ...valid, operations: [put("bad", "line", [100, 160, 801, 200], "")] };
export const journey = {
  mode: "create", title: "The letter", help: "givens", description: "Follow the letter from Mira through Joel to Sam.",
  operations: [put("mira", "box", [35, 115, 145, 180], "Mira", "blue"),
    put("toJoel", "arrow", [155, 147, 235, 147], "", "blue"),
    put("joel", "box", [245, 115, 355, 180], "Joel", "teal"),
    put("toSam", "arrow", [365, 147, 445, 147], "", "teal"),
    put("sam", "box", [455, 115, 565, 180], "Sam", "primary")],
};
