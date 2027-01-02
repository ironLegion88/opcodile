# fails: crocodile
.text
    move  $s0, $zero
next:
    lb    $t0, 0($a0)
    addiu $s0, $s0, 1
    addiu $a0, $a0, 1
    bne   $t0, $zero, next
