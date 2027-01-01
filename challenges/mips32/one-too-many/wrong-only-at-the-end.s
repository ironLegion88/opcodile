# fails: an empty array
.text
    move  $s0, $zero
    move  $t0, $zero
next:
    lw    $t1, 0($a0)
    bne   $t1, $zero, skip
    addiu $s0, $s0, 1
skip:
    addiu $a0, $a0, 4
    addiu $t0, $t0, 1
    blt   $t0, $a1, next
