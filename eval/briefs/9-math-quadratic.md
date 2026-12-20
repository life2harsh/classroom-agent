# Solve quadratic equation ax^2 + bx + c = 0

Read coefficients a, b, c from stdin (one per line). Compute the discriminant d = b^2 - 4ac and output:

- If d > 0: two real roots, printed as "Root 1: X.XXXXXX" and "Root 2: X.XXXXXX"
- If d = 0: one real root, printed as "Root: X.XXXXXX"
- If d < 0: complex roots, printed as "Root 1: X.XXXXXX + Y.YYYYYYi" and "Root 2: X.XXXXXX - Y.YYYYYYi"

Handle edge case: if a = 0, it's not quadratic, print "Error: not a quadratic equation".

Program must complete within 5 seconds.