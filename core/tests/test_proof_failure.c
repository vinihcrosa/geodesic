#include "check.h"
#include "geodesic/geodesic.h"

int main(void) {
    CHECK(geo_interface_version() == -1);
    return 0;
}
