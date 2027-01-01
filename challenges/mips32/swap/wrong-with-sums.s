# fails: a word with itself
.text
    lw    $t0, 0($a0)
    lw    $t1, 0($a1)
    addu  $t0, $t0, $t1
    sw    $t0, 0($a0)
    lw    $t1, 0($a1)
    subu  $t1, $t0, $t1
    sw    $t1, 0($a1)
    lw    $t0, 0($a0)
    subu  $t0, $t0, $t1
    sw    $t0, 0($a0)
