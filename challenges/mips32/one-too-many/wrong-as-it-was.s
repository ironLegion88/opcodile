# fails: three words
.text
    move  $s0, $zero
    move  $t0, $zero
next:
    bgt   $t0, $a1, done
    lw    $t1, 0($a0)
    bne   $t1, $zero, skip
    addiu $s0, $s0, 1
skip:
    addiu $a0, $a0, 4
    addiu $t0, $t0, 1
    b     next
done:
