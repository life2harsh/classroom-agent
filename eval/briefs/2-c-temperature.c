// Read a temperature in Celsius from stdin and convert to Fahrenheit
#include <stdio.h>
#include <stdlib.h>

int main() {
    double celsius;
    if (scanf("%lf", &celsius) != 1) {
        printf("Error: invalid temperature\n");
        return 1;
    }

    if (celsius < -273.15) {
        printf("Error: below absolute zero\n");
        return 1;
    }

    double fahrenheit = celsius * 9.0 / 5.0 + 32.0;
    printf("%.1f\n", fahrenheit);

    return 0;
}