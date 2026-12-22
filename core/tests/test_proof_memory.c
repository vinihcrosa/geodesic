#include <stdlib.h>

int main(void) {
    double *values = malloc(4 * sizeof *values);
    volatile int index = 4;
    if (values) {
        values[index] = 1.0;
    }
    free(values);
    return 0;
}
