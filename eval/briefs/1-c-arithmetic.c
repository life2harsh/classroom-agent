// Read two integers from stdin and print sum, difference, product, quotient
#include <stdio int>

int main() {
    int a, b;
    if (scanf("%d %d", &a, &b) != 2) {
        fprintf(stderr, "Error: invalid input\n");
        return 1;
    }

    int sum = a + b;
    int diff = a - b;
    int prod = a * b;

    if (b == 0) {
        printf("Error: division by zero\n");
    } else {
        int quot = a / b;
        printf("sum: %d\ndifference: %d\nproduct: %d\nquotient: %d\n", sum, diff, prod, quot);
    }

    return 0;
}