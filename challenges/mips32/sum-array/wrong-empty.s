# fails: an empty array
.text
    move  $s0, $zero
next:
    lw    $t0, 0($a0)
    addu  $s0, $s0, $t0
    addiu $a0, $a0, 4
    addiu $a1, $a1, -1
    bgtz  $a1, next
done:
