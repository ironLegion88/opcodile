# fails: an empty text
.text
    move  $s0, $zero
next:
    addiu $s0, $s0, 1
    addiu $a0, $a0, 1
    lb    $t0, 0($a0)
    bne   $t0, $zero, next
